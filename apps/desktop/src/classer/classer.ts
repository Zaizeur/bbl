import { attachItemSkill, canonicalUrl, classifyItem, goneClaims, importedKey, listReadings, planMore, importSource, PERSON_SOURCE, MINE_SOURCE, isRefreshable, sqlImportRepo, transcribeImages, type Extracted, type ImportInput, type ImportResult, type Reading, type Replaced } from "@bbl/import";
import type { BblEvents, LlmImage, Provider, UserProfile } from "@bbl/contracts";
import { TYPOLOGIES } from "@bbl/demo";
import type { AgentSettings } from "../settings/agent-settings";
import { resolveRoute } from "../settings/agent-settings";
import type { Db, HandlerResult, TaskQueue } from "../queue/task-queue";
import { submitMessage } from "./InboxView";

const TYPOLOGY_IDS = Object.keys(TYPOLOGIES) as [string, ...string[]];

export interface ClasserDeps {
  db: Db;
  queue: Pick<TaskQueue, "on" | "enqueue">;
  provider: Provider;
  /** Commande Tauri http_fetch (le réseau passe par le cœur Rust). */
  fetch(url: string): Promise<{ status: number; body: string; finalUrl: string }>;
  parseHtml(html: string, url: string): Document;
  extractPdf(data: Uint8Array, fileName: string): Promise<Extracted | null>;
  settings(): AgentSettings;
  newId(): string;
  now(): string;
  emit<K extends keyof BblEvents>(name: K, data: BblEvents[K]): void;
}

/** Une page injoignable mérite un nouvel essai ; les autres erreurs d'import sont définitives. */
const isTransient = (r: ImportResult) => r.status === "error" && r.message.startsWith("Page injoignable");

/**
 * Importe tout de suite (sans LLM) puis met la classification en file.
 * Sert aux PDF et au texte collé, et au gestionnaire « import » pour les liens.
 */
export async function importAndQueue(input: ImportInput, deps: ClasserDeps): Promise<ImportResult> {
  // Remplacer le texte pendant son analyse enregistrerait l'ancienne sur le nouveau.
  if (input.kind === "text" && input.url && (await isAnalyzing(deps.db, input.url))) {
    return { status: "error", message: "Ce contenu est en cours d'analyse : réessaie dans un instant." };
  }
  // Une analyse en attente lirait le nouveau texte avec ce qu'elle savait de l'ancien.
  if (input.kind === "url" && input.refresh && (await isUnfinished(deps.db, input.url))) {
    return { status: "error", message: "L'analyse de ce contenu n'est pas finie : réessaie quand elle l'est." };
  }
  const r = await importSource(input, {
    repo: sqlImportRepo(deps.db), fetch: deps.fetch, parseHtml: deps.parseHtml, extractPdf: deps.extractPdf,
    now: deps.now, newId: deps.newId,
  });
  if (r.status === "imported") await deps.queue.enqueue("classify", { itemId: r.item.id });
  if (r.status === "replaced") await queueReplaced(r.item.id, r, deps);
  // Le lien a fini par passer : ses anciens abandons ne sont plus à montrer.
  if (input.kind === "url" && !isTransient(r)) {
    await deps.db.run("DELETE FROM task_queue WHERE kind = 'import' AND status = 'failed' AND json_extract(payload, '$.url') = ?", [input.url]);
  }
  return r;
}

const isAnalyzing = async (db: Db, url: string): Promise<boolean> => {
  if (!URL.canParse(url)) return false;
  const item = await sqlImportRepo(db).findItemByUrl(canonicalUrl(url));
  if (!item) return false;
  const rows = await db.all(
    "SELECT 1 FROM task_queue WHERE kind = 'classify' AND status = 'running' AND json_extract(payload, '$.itemId') = ?", [item.id]);
  return rows.length > 0;
};

const isUnfinished = async (db: Db, url: string): Promise<boolean> => {
  if (!URL.canParse(url)) return false;
  const rows = await db.all(
    `SELECT 1 FROM task_queue t JOIN knowledge_item k ON k.id = json_extract(t.payload, '$.itemId')
     WHERE t.kind = 'classify' AND t.status IN ('queued','running','paused') AND k.canonical_url = ?`, [canonicalUrl(url)]);
  return rows.length > 0;
};

/** Relit une page déjà importée ; rend le message à afficher. */
export async function refreshImport(url: string, deps: ClasserDeps): Promise<{ message: string; accepted: boolean }> {
  const r = await importAndQueue({ kind: "url", url, refresh: true }, deps);
  if (r.status === "unchanged") return { message: submitMessage("unchanged"), accepted: true };
  if (r.status === "error" || r.status === "unsupported") return { message: r.message, accepted: false };
  if (r.status !== "replaced") return { message: "Ce contenu ne peut pas être relu.", accepted: false };
  // Ce qui est déjà écarté ne compte pas.
  const dead = new Set((await deps.db.all<{ id: string }>("SELECT id FROM claim WHERE item_id = ? AND status IN ('rejected','obsolete')", [r.item.id])).map((c) => c.id));
  const gone = (await goneClaims(deps.db, r.item.id)).filter((id) => !dead.has(id)).length;
  const kept = gone === 0 ? "" : ` ${gone > 1 ? `${gone} savoirs citent` : "1 savoir cite"} un passage qui n'y est plus : `
    + "rien n'est effacé, et seule une contradiction changera leur état.";
  return { message: `La page a changé : l'analyse repart sur les nouveaux passages.${kept}`, accepted: true };
}

/**
 * Relance l'analyse d'un post remplacé par son fil, avec une seule tâche. Une analyse pas encore finie
 * n'a rien jugé de plus : on garde ce qu'elle savait déjà.
 */
async function queueReplaced(itemId: string, { previousText, analyzed }: { previousText: string; analyzed: boolean }, deps: ClasserDeps): Promise<void> {
  const ofItem = "FROM task_queue WHERE kind = 'classify' AND json_extract(payload, '$.itemId') = ?";
  const [open] = await deps.db.all<{ payload: string }>(`SELECT payload ${ofItem} AND status <> 'done' AND json_extract(payload, '$.attachOnly') IS NULL`, [itemId]);
  const claimIds = (await deps.db.all<{ id: string }>("SELECT id FROM claim WHERE item_id = ?", [itemId])).map((c) => c.id);
  const earlier = open ? (JSON.parse(open.payload) as { replaced?: Replaced }).replaced : undefined;
  const replaced: Replaced = {
    text: earlier?.text ?? (claimIds.length > 0 ? previousText : undefined),
    claimIds: open ? earlier?.claimIds ?? [] : claimIds,
    settledIds: analyzed ? claimIds : earlier?.settledIds,
  };
  await deps.db.run(`DELETE ${ofItem}`, [itemId]);
  await deps.queue.enqueue("classify", { itemId, replaced });
}

/** Une capture en attente de lecture : ses morceaux restent dans la base jusqu'à la transcription. */
export interface TranscribeJob {
  jobId: string;
  name: string;
  images: LlmImage[];
}

/** Lit la capture, importe le texte, puis efface la tâche et les images avec elle. */
async function transcribe(job: TranscribeJob, deps: ClasserDeps): Promise<HandlerResult> {
  const r = await transcribeImages(job.images, { provider: deps.provider, route: resolveRoute(deps.settings(), "extractor") });
  if (!r.ok) {
    return r.error === "rate_limited" ? { status: "rate_limited", resumeAt: r.resumeAt } : { status: "failed", message: r.message };
  }
  const imported = await importAndQueue({ kind: "image", text: r.value.texte, title: r.value.titre.trim() || job.name }, deps);
  if (imported.status === "error") return { status: "failed", message: imported.message };
  await deps.db.run("DELETE FROM task_queue WHERE kind = 'transcribe' AND json_extract(payload, '$.jobId') = ?", [job.jobId]);
  return { status: "done" };
}

/** Enregistre les gestionnaires « import » (lien ou texte), « transcribe » (image) et « classify » (Extracteur puis Juge). */
export function registerClasser(deps: ClasserDeps): void {
  deps.queue.on("import", async (payload): Promise<HandlerResult> => {
    const r = await importAndQueue(payload as ImportInput, deps);
    return isTransient(r) && r.status === "error" ? { status: "failed", message: r.message } : { status: "done" };
  });
  deps.queue.on("transcribe", (payload) => transcribe(payload as TranscribeJob, deps));
  deps.queue.on("classify", async (payload): Promise<HandlerResult> => {
    const s = deps.settings();
    const { itemId, attachOnly, replaced, limit } = payload as { itemId: string; attachOnly?: boolean; replaced?: Replaced; limit?: number };
    const classify = {
      db: deps.db, provider: deps.provider, typologies: TYPOLOGY_IDS, newId: deps.newId, now: deps.now, emit: deps.emit,
      routes: { extractor: resolveRoute(s, "extractor"), relation_judge: resolveRoute(s, "relation_judge") },
    };
    return attachOnly ? attachItemSkill(itemId, classify) : classifyItem(itemId, classify, replaced, limit);
  });
}

/** Contenus analysés dont aucune affirmation n'est dans l'arbre, et qu'aucune analyse en file ne va traiter. */
export async function listUnattached(db: Db): Promise<string[]> {
  const rows = await db.all<{ id: string }>(
    `SELECT id FROM knowledge_item WHERE status = 'classified'
       AND EXISTS (SELECT 1 FROM claim c WHERE c.item_id = knowledge_item.id AND c.status <> 'rejected')
       AND NOT EXISTS (SELECT 1 FROM claim c JOIN skill_claim sc ON sc.claim_id = c.id WHERE c.item_id = knowledge_item.id)
       AND NOT EXISTS (SELECT 1 ${TASK_OF_ITEM} AND t.status IN ('queued','running','paused'))
     ORDER BY imported_at`, []);
  return rows.map((r) => r.id);
}

/** Met en file le rattrapage de ces contenus : un appel à l'Extracteur chacun. */
export async function attachUnattached(db: Db, queue: Pick<TaskQueue, "enqueue">): Promise<number> {
  const ids = await listUnattached(db);
  for (const itemId of ids) {
    // Seuls les anciens rattrapages sont remplacés : une analyse complète en échec garde sa relance (le Juge reste dû).
    await db.run(
      "DELETE FROM task_queue WHERE kind = 'classify' AND status = 'failed' AND json_extract(payload, '$.itemId') = ? AND json_extract(payload, '$.attachOnly')", [itemId]);
    await queue.enqueue("classify", { itemId, attachOnly: true });
  }
  return ids.length;
}

/** Lit la suite d'un contenu long, que l'import n'a pas lu en entier. */
export async function queueMore(db: Db, queue: Pick<TaskQueue, "enqueue">, itemId: string): Promise<void> {
  // Une analyse en file ou en échec va d'abord au bout.
  const open = await db.all("SELECT 1 FROM task_queue WHERE kind = 'classify' AND status <> 'done' AND json_extract(payload, '$.itemId') = ?", [itemId]);
  const task = open.length === 0 ? await planMore(db, itemId) : null;
  if (task) await queue.enqueue("classify", task);
}

/** Recopie le profil déclaré à l'onboarding dans user_profile, que lit l'Extracteur. */
export async function syncProfile(db: Db, p: UserProfile): Promise<void> {
  await db.run(
    `INSERT INTO user_profile (id, typologies, level, tools, goal, language) VALUES (1,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET typologies = excluded.typologies, level = excluded.level, tools = excluded.tools, goal = excluded.goal`,
    [JSON.stringify(p.typologies), p.level, JSON.stringify(p.tools), p.goal, p.language]);
}

export interface InboxRow {
  id: string;
  title: string;
  status: string;
  summary: string | null;
  score: number | null;
  /** « Pourquoi ça te concerne », texte simple venu de l'Extracteur. */
  why: string | null;
  /** Adresse d'un post X, sous laquelle coller le fil complet. */
  threadUrl?: string;
  /** Adresse d'une page que l'app peut relire. */
  pageUrl?: string;
  /** Compétence de l'arbre nourrie par ce contenu. */
  skill?: string | null;
  importedAt: string;
  /** Source que l'utilisateur peut juger fiable, ou qu'il a déjà jugée telle (`trusted`). */
  source?: { key: string; trusted: boolean };
  /** Contenu long, lu en plusieurs appels : où en est la lecture. */
  reading?: Reading & { busy: boolean };
  /** Vrai quand rien ne fera avancer ce contenu (ou ce lien) sans une relance. */
  retry?: boolean;
}

const TASK_OF_ITEM = "FROM task_queue t WHERE t.kind = 'classify' AND json_extract(t.payload, '$.itemId') = knowledge_item.id";

const isXPost = (url: string | null) => Boolean(url && /^https:\/\/x\.com\/\w+\/status\/\d+$/.test(url));

/** Ni un éditeur ni une personne du catalogue : la seule source sur laquelle l'utilisateur a à trancher. */
function trustable(r: Record<string, unknown>): Pick<InboxRow, "source"> {
  const url = (r.source_url as string | null) ?? "";
  if (!r.anonymous || !r.canonical_url || (url.startsWith(PERSON_SOURCE) && !url.startsWith(MINE_SOURCE))) return {};
  const key = importedKey(url, r.canonical_url as string);
  return key ? { source: { key, trusted: url.startsWith(MINE_SOURCE) } } : {};
}

/** Derniers imports pour la boîte de réception. */
export async function listImports(db: Db, limit = 50): Promise<InboxRow[]> {
  const rows = await db.all<Record<string, unknown>>(
    `SELECT id, canonical_url, title, status, summary, score, relevance_reason, imported_at,
       status IN ('pending','classified')
         AND NOT EXISTS (SELECT 1 ${TASK_OF_ITEM} AND t.status IN ('queued','running','paused'))
         AND (status = 'pending' OR EXISTS (SELECT 1 ${TASK_OF_ITEM} AND t.status = 'failed')) AS retry,
       EXISTS (SELECT 1 ${TASK_OF_ITEM} AND t.status IN ('queued','running','paused')) AS busy,
       (SELECT s.title FROM claim c JOIN skill_claim sc ON sc.claim_id = c.id JOIN skill s ON s.id = sc.skill_id WHERE c.item_id = knowledge_item.id LIMIT 1) AS skill,
       (SELECT s.url FROM source s WHERE s.id = knowledge_item.source_id AND s.product IS NULL AND s.kind = 'manual') AS source_url,
       EXISTS (SELECT 1 FROM source s WHERE s.id = knowledge_item.source_id AND s.product IS NULL AND s.kind = 'manual') AS anonymous
     FROM knowledge_item ORDER BY imported_at DESC LIMIT ?`, [limit]);
  const readings = await listReadings(db);
  return rows.map((r) => ({ id: r.id as string, title: r.title as string, status: r.status as string,
    summary: (r.summary as string) ?? null, score: (r.score as number) ?? null,
    why: (r.relevance_reason as string) ?? null, skill: (r.skill as string) ?? null, importedAt: r.imported_at as string, retry: Boolean(r.retry),
    ...trustable(r),
    ...(readings.has(r.id as string) ? { reading: { ...readings.get(r.id as string)!, busy: Boolean(r.busy) } } : {}),
    ...(isXPost(r.canonical_url as string | null) ? { threadUrl: r.canonical_url as string } : {}),
    ...(r.canonical_url && isRefreshable(r.canonical_url as string) && (r.status === "classified" || r.status === "error")
      ? { pageUrl: r.canonical_url as string } : {}) }));
}

/** Liens abandonnés après trois essais : aucun contenu n'a été créé, seule la tâche en garde la trace. */
export async function listFailedLinks(db: Db): Promise<InboxRow[]> {
  const rows = await db.all<{ id: string; url: string | null; at: string }>(
    `SELECT id, json_extract(payload, '$.url') AS url, created_at AS at FROM task_queue
     WHERE kind = 'import' AND status = 'failed' GROUP BY url ORDER BY at DESC`, []);
  return rows.map((r) => ({ id: r.id, title: r.url ?? "Lien", status: "unreachable", summary: null, score: null,
    why: null, importedAt: r.at, retry: true }));
}

/** Images pas encore transcrites : aucun contenu n'existe encore, seule la tâche les porte. */
export async function listImages(db: Db): Promise<InboxRow[]> {
  const rows = await db.all<{ id: string; name: string; status: string; at: string }>(
    `SELECT id, json_extract(payload, '$.name') AS name, status, created_at AS at FROM task_queue
     WHERE kind = 'transcribe' AND status <> 'done' ORDER BY at DESC`, []);
  return rows.map((r) => ({ id: r.id, title: r.name, status: r.status === "failed" ? "unreadable" : "reading", summary: null,
    score: null, why: null, importedAt: r.at, retry: r.status === "failed" }));
}

/** Remet en file le téléchargement d'un lien ou l'analyse d'un contenu, avec trois nouveaux essais. */
export async function retryImport(db: Db, queue: Pick<TaskQueue, "enqueue">, id: string): Promise<void> {
  const tasks = await db.all<{ id: string; status: string; payload: string }>(
    `SELECT id, status, payload FROM task_queue WHERE (kind IN ('import','transcribe') AND id = ?)
       OR (kind = 'classify' AND json_extract(payload, '$.itemId') = ?)`, [id, id]);
  // Déjà en file (double clic) : ne rien ajouter.
  if (tasks.some((t) => t.status !== "failed" && t.status !== "done")) return;
  const failed = tasks.filter((t) => t.status === "failed");
  if (failed.length === 0) {
    // Contenu enregistré sans tâche (app coupée entre les deux écritures).
    const [item] = await db.all("SELECT id FROM knowledge_item WHERE id = ? AND status = 'pending'", [id]);
    if (item) await queue.enqueue("classify", { itemId: id });
    return;
  }
  // Les parties dont la réponse était inexploitable sont à relire ; celles déjà lues restent.
  await db.run("DELETE FROM item_part WHERE item_id = ? AND state = 'failed'", [id]);
  // Une analyse complète et un rattrapage peuvent avoir échoué tous les deux : chacun repart une fois.
  const seen = new Set<string>();
  for (const t of failed) {
    if (seen.has(t.payload)) await db.run("DELETE FROM task_queue WHERE id = ?", [t.id]);
    else await db.run("UPDATE task_queue SET status = 'queued', attempts = 0 WHERE id = ?", [t.id]);
    seen.add(t.payload);
  }
}
