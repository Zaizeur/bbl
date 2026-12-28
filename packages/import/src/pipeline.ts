import type { BblEvents, KnowledgeItem, LlmRoute, Provider, Source } from "@bbl/contracts";
import {
  alreadyRead, attachSkill, checkQuotes, loadParts, MAX_AUTO_PARTS, mergeParts, nextPart, paidParts, relevanceScore, runExtractor, saveExtraction, savePart, SINGLE_CHARS,
  unattachedClaims, type PartContext,
} from "./extractor";
import { linkSkill } from "./extractor/links";
import { relateItemClaims } from "./relations";
import { effectiveTrust } from "./relations/trust";
import type { SqlDb } from "./repo";

/** Même forme que le HandlerResult de la file (apps/desktop/src/queue), sans en dépendre. */
export type ClassifyResult = { status: "done" }
  /** Une partie d'un contenu long est lue et gardée : la même tâche continue, après ce qui est plus urgent. */
  | { status: "more" }
  | { status: "rate_limited"; resumeAt?: string } | { status: "failed"; message: string };

export interface ClassifyDeps {
  db: SqlDb;
  provider: Provider;
  routes: { extractor: LlmRoute; relation_judge: LlmRoute };
  typologies: readonly [string, ...string[]];
  newId(): string;
  now(): string;
  emit<K extends keyof BblEvents>(name: K, data: BblEvents[K]): void;
}

/** Post remplacé par son fil : ancien texte, et affirmations déjà jugées (à ne pas rejuger : un arbitrage serait défait). */
export interface Replaced {
  text?: string;
  claimIds: string[];
  /** Affirmations d'une analyse allée au bout : sans compétence, c'est que l'utilisateur les a retirées de l'arbre. */
  settledIds?: string[];
}

const json = (v: unknown): string[] => {
  try {
    const a = JSON.parse(String(v ?? "[]"));
    return Array.isArray(a) ? a.map(String) : [];
  } catch {
    return [];
  }
};

const itemRow = async (db: SqlDb, itemId: string) => (await db.all(
  `SELECT k.*, s.trust_level, s.product AS source_product, s.user_trusted
   FROM knowledge_item k JOIN source s ON s.id = k.source_id WHERE k.id = ?`, [itemId]))[0];

const itemOf = (row: Record<string, unknown>): KnowledgeItem => ({
  id: row.id as string, sourceId: row.source_id as string, canonicalUrl: (row.canonical_url as string) ?? null, title: row.title as string,
  author: (row.author as string) ?? null, publishedAt: (row.published_at as string) ?? null, importedAt: row.imported_at as string,
  text: row.text as string, summary: null, typology: null, simhash: (row.simhash as string) ?? null, score: null, relevanceReason: null,
  status: row.status as KnowledgeItem["status"],
});

/** Appelle l'Extracteur sur un contenu enregistré (ou un passage), avec le profil et les compétences actuels. */
async function extract(row: Record<string, unknown>, deps: ClassifyDeps, part?: PartContext & { text: string }) {
  const { db } = deps;
  const item: KnowledgeItem = { ...itemOf(row), ...(part ? { text: part.text } : {}) };
  const profileRow = (await db.all("SELECT typologies, level, tools, goal FROM user_profile WHERE id = 1", []))[0];
  const profile = {
    typologies: json(profileRow?.typologies), level: (profileRow?.level as string) ?? "beginner",
    tools: json(profileRow?.tools), goal: (profileRow?.goal as string) ?? null,
  };
  const skills = (await db.all("SELECT slug, title FROM skill ORDER BY slug", [])).map((s) => ({ slug: s.slug as string, title: s.title as string }));
  const trust = trustOf(row);
  const res = await runExtractor(item, trust, { profile, skills, typologies: deps.typologies },
    { provider: deps.provider, route: deps.routes.extractor }, part);
  return { item, res };
}

function trustOf(row: Record<string, unknown>): Source["trustLevel"] {
  // Confiance de la source pour le score ; le niveau A par produit est réévalué affirmation par affirmation par le Juge.
  const sourceTrust = row.trust_level as Source["trustLevel"];
  return sourceTrust === "A" ? "A" : effectiveTrust(sourceTrust, null, null, Boolean(row.user_trusted));
}

/**
 * Contenu trop long pour un seul appel : une partie par passage dans la file, gardée aussitôt, puis toutes réunies et enregistrées
 * d'un coup. Coupé n'importe où, rien n'est repayé. Une réponse inexploitable laisse la partie « non lue » sans bloquer les autres.
 * Rend null quand tout est enregistré et que le Juge peut passer.
 */
async function readLong(row: Record<string, unknown>, deps: ClassifyDeps, limit: number, replaced?: Replaced): Promise<ClassifyResult | null> {
  const { db } = deps;
  const itemId = row.id as string;
  const text = row.text as string;
  const again = row.status === "classified";
  let parts = await loadParts(db, itemId);
  for (let next = nextPart(text, parts); next && paidParts(parts) < limit; next = nextPart(text, parts)) {
    const passage = text.slice(next.start, next.end);
    if (!replaced?.text || !alreadyRead(passage, replaced.text)) {
      const saved = again ? await savedClaims(db, itemId) : [];
      const sofar = mergeParts(parts, saved);
      const [skill] = await db.all(`SELECT s.slug, s.title FROM claim c JOIN skill_claim sc ON sc.claim_id = c.id JOIN skill s ON s.id = sc.skill_id
        WHERE c.item_id = ? LIMIT 1`, [itemId]) as { slug: string; title: string }[];
      const percent = (n: number) => Math.round((100 * n) / text.length);
      const { res } = await extract(row, deps, {
        text: passage, from: percent(next.start), to: percent(next.end),
        summary: sofar?.summary ?? (row.summary as string) ?? null, skill: skill ?? (sofar?.claims.length ? sofar.skill : null),
        claims: [...saved, ...(sofar?.claims ?? [])].map((c) => c.text),
      });
      if (res.ok) await savePart(db, itemId, { ...next, state: "read", output: res.output });
      else if (res.error === "invalid_schema" || res.error === "no_valid_claim") await savePart(db, itemId, { ...next, state: "failed", output: null });
      else return res.error === "rate_limited" ? { status: "rate_limited", resumeAt: res.resumeAt } : { status: "failed", message: res.message };
      return { status: "more" };
    }
    // Page relue : ce passage n'a pas changé, ses affirmations sont déjà là.
    await savePart(db, itemId, { ...next, state: "read", output: null });
    parts = await loadParts(db, itemId);
  }

  const merged = mergeParts(parts, again ? await savedClaims(db, itemId) : []);
  if (!merged) {
    if (parts.some((p) => p.state === "failed")) return { status: "failed", message: "Claude n'a donné aucune réponse exploitable pour ce contenu." };
    // Rien de nouveau à lire dans la page relue.
    await db.run("UPDATE knowledge_item SET status = 'classified' WHERE id = ?", [itemId]);
    return null;
  }
  const trust = trustOf(row);
  const output = { ...merged, claims: checkQuotes(text, merged.claims).kept };
  // Suite d'une lecture, ou page relue dont une partie n'a pas changé : le début, déjà jugé, compte toujours.
  const partial = again || parts.some((p) => p.state === "read" && !p.output);
  if (partial) output.typology = (row.typology as string) ?? output.typology;
  // Une suite moins utile que le début ne fait pas baisser la note du contenu.
  const before = row.score as number | null;
  const score = relevanceScore(output, trust);
  if (partial && before !== null && before >= score) output.relevance = { ...output.relevance, why: (row.relevance_reason as string) ?? output.relevance.why };
  await saveExtraction(db, itemOf(row), {
    ok: true, output, rejected: [], score: partial && before !== null ? Math.max(before, score) : score, trust,
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: 0 },
  }, deps, replaced);
  return null;
}

const savedClaims = async (db: SqlDb, itemId: string) =>
  await db.all("SELECT text, quote FROM claim WHERE item_id = ? ORDER BY rowid", [itemId]) as { text: string; quote: string }[];

/**
 * Rattrapage d'un contenu analysé avant que les imports ne remplissent l'arbre : l'Extracteur propose la compétence,
 * et seules les affirmations déjà enregistrées y sont rattachées (rien d'autre n'est réécrit).
 */
export async function attachItemSkill(itemId: string, deps: ClassifyDeps): Promise<ClassifyResult> {
  const { db } = deps;
  const row = await itemRow(db, itemId);
  if (!row || row.status !== "classified") return { status: "done" };
  const claims = await unattachedClaims(db, itemId);
  if (claims.length === 0) return { status: "done" };
  // Rattrapage coupé au milieu : la compétence est déjà choisie, on finit sans nouvel appel.
  const [begun] = await db.all("SELECT sc.skill_id FROM skill_claim sc JOIN claim c ON c.id = sc.claim_id WHERE c.item_id = ? LIMIT 1", [itemId]);
  if (begun) {
    for (const id of claims) await db.run("INSERT INTO skill_claim (skill_id, claim_id, weight) VALUES (?,?,1)", [begun.skill_id as string, id]);
    return { status: "done" };
  }
  if (!deps.routes.extractor.enabled) return { status: "failed", message: "L'Extracteur est désactivé dans les réglages." };
  const { res } = await extract(row, deps);
  if (!res.ok) {
    return res.error === "rate_limited" ? { status: "rate_limited", resumeAt: res.resumeAt } : { status: "failed", message: res.message };
  }
  const { slug, title } = res.output.skill;
  if (await attachSkill(db, res.output, claims, deps.newId)) {
    deps.emit("skill.proposed", { itemId, slug, title });
  }
  await linkSkill(db, slug, res.output.links);
  return { status: "done" };
}

/**
 * Tâche « classify » : Extracteur puis Juge de relations sur un contenu importé.
 * Rejouable : un contenu déjà classé ne repasse que par le Juge (relations et statuts sont idempotents).
 * `limit` : lire la suite d'un contenu long déjà classé, jusqu'à ce nombre d'appels en tout.
 */
export async function classifyItem(itemId: string, deps: ClassifyDeps, replaced?: Replaced, limit?: number): Promise<ClassifyResult> {
  const { db } = deps;
  const row = await itemRow(db, itemId);
  if (!row) return { status: "failed", message: `Contenu introuvable : ${itemId}` };
  const status = row.status as KnowledgeItem["status"];
  if (status === "duplicate" || status === "error") return { status: "done" };

  if ((status === "pending" && (row.text as string).length > SINGLE_CHARS) || (status === "classified" && limit !== undefined)) {
    if (!deps.routes.extractor.enabled) return { status: "failed", message: "L'Extracteur est désactivé dans les réglages." };
    const step = await readLong(row, deps, limit ?? MAX_AUTO_PARTS, replaced);
    if (step) return step;
  } else if (status === "pending") {
    if (!deps.routes.extractor.enabled) return { status: "failed", message: "L'Extracteur est désactivé dans les réglages." };
    const { item, res } = await extract(row, deps);
    if (!res.ok) {
      if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
      if (res.error === "no_valid_claim") {
        // Un fil qui remplace un post garde les affirmations de celui-ci : le contenu reste exploitable.
        await db.run(`UPDATE knowledge_item SET status = CASE WHEN EXISTS (SELECT 1 FROM claim WHERE item_id = knowledge_item.id)
          THEN 'classified' ELSE 'error' END WHERE id = ?`, [itemId]);
        return { status: "done" };
      }
      return { status: "failed", message: res.message };
    }
    await saveExtraction(db, item, res, deps, replaced);
  }

  if (!deps.routes.relation_judge.enabled) return { status: "done" };
  const rel = await relateItemClaims(db, itemId, { ...deps, route: deps.routes.relation_judge }, replaced?.claimIds);
  if (rel.rateLimited) return { status: "rate_limited", resumeAt: rel.rateLimited.resumeAt };
  if (rel.failed.length > 0 && rel.judged === 0) {
    return { status: "failed", message: `Juge de relations en panne : ${rel.failed[0]!.message}` };
  }
  return { status: "done" };
}
