import type { BblEvents, ClaimStatus, LlmRoute, Provider } from "@bbl/contracts";
import { bareQuote, normalizeForQuote } from "../extractor/quotes";
import type { SqlDb } from "../repo";
import { nearbyClaims, type ClaimRef } from "./candidates";
import { corroborate, SAME_MARK } from "./corroborate";
import { judgePairs, type Judgement } from "./judge";
import { decide, effectiveTrust, type Trust } from "./trust";

export interface StatusDeps {
  newId(): string;
  now(): string;
  emit<K extends keyof BblEvents>(name: K, data: BblEvents[K]): void;
}

/** Paires comparées au plus pour un contenu : 5 par affirmation jusqu'à 30, puis moins, pour qu'une longue source ne lance pas des centaines d'appels. */
const MAX_PAIRS = 150;

interface Row extends ClaimRef { status: ClaimStatus; date: string | null; published: boolean; trust: Trust }

async function loadClaims(db: SqlDb, where: string, params: string[]): Promise<Row[]> {
  const rows = await db.all(
    `SELECT c.id, c.item_id, c.text, c.product, c.status, COALESCE(k.published_at, k.imported_at) AS date, k.published_at, s.trust_level, s.product AS source_product, s.user_trusted
     FROM claim c JOIN knowledge_item k ON k.id = c.item_id JOIN source s ON s.id = k.source_id WHERE ${where}`, params);
  return rows.map((r) => ({
    id: r.id as string, itemId: r.item_id as string, text: r.text as string, product: (r.product as string) ?? null,
    status: r.status as ClaimStatus, date: (r.date as string) ?? null, published: r.published_at != null,
    trust: effectiveTrust(r.trust_level as Trust, (r.source_product as string) ?? null, (r.product as string) ?? null, Boolean(r.user_trusted)),
  }));
}

/** Change un statut et le journalise dans claim_event (réversible). */
export async function setStatus(db: SqlDb, claimId: string, from: ClaimStatus, to: ClaimStatus,
  cause: "source" | "verification" | "arbitration", deps: StatusDeps, undoable = true): Promise<void> {
  if (from === to) return;
  await db.run("UPDATE claim SET status = ? WHERE id = ?", [to, claimId]);
  await db.run("INSERT INTO claim_event (id, claim_id, old_status, new_status, cause, at, undoable) VALUES (?,?,?,?,?,?,?)",
    [deps.newId(), claimId, from, to, cause, deps.now(), undoable ? 1 : 0]);
  deps.emit("claim.status_changed", { claimId, from, to, cause });
}

/** La plus récente des deux est celle publiée en dernier (date de publication, sinon d'import), pas la dernière importée. */
function byDate(a: Row, b: Row): { earlier: Row; later: Row } {
  return a.date && b.date && a.date < b.date ? { earlier: a, later: b } : { earlier: b, later: a };
}

/** Affirmations d'un contenu dont la citation n'est plus dans son texte : la page a changé depuis leur analyse. */
export async function goneClaims(db: SqlDb, itemId: string): Promise<string[]> {
  const rows = await db.all("SELECT c.id, c.quote, k.text FROM claim c JOIN knowledge_item k ON k.id = c.item_id WHERE c.item_id = ?", [itemId]);
  const text = rows[0] ? normalizeForQuote(rows[0].text as string) : "";
  return rows.filter((r) => !text.includes(bareQuote(r.quote as string))).map((r) => r.id as string);
}

/** La nouvelle version redit l'ancienne : l'ancienne reste (cours, révisions) et prend la citation actuelle. */
async function keepOld(db: SqlDb, oldId: string, newId: string): Promise<boolean> {
  // Déjà reliée à d'autres (analyse reprise) : la retirer déferait ces liens, on la garde.
  const linked = await db.all("SELECT 1 FROM claim_relation WHERE from_id = ? OR to_id = ? UNION ALL SELECT 1 FROM claim WHERE superseded_by = ?", [newId, newId, newId]);
  if (linked.length > 0) return false;
  const quote = (await db.all("SELECT quote FROM claim WHERE id = ?", [newId]))[0]?.quote as string | undefined;
  if (!quote) return false;
  // La nouvelle d'abord : coupé ici, il ne reste que l'ancienne avec sa citation d'avant, jamais un doublon.
  await db.run("DELETE FROM skill_claim WHERE claim_id = ?", [newId]);
  await db.run("DELETE FROM claim_event WHERE claim_id = ?", [newId]);
  await db.run("DELETE FROM claim WHERE id = ?", [newId]);
  await db.run("UPDATE claim SET quote = ? WHERE id = ?", [quote, oldId]);
  return true;
}

/**
 * Relations des affirmations d'un contenu avec celles déjà connues : paires proches (code),
 * Juge de relations (LLM, par paire, ancienne puis nouvelle par date de publication),
 * puis règles de confiance (code) et journal des statuts. Un vieil article importé tard ne peut
 * donc pas rendre obsolète une information plus récente.
 * Rejouable : seules les paires sans relation enregistrée repassent par le Juge.
 */
export async function relateItemClaims(db: SqlDb, itemId: string,
  deps: StatusDeps & { provider: Provider; route: LlmRoute }, alreadyJudged: string[] = []) {
  const own = await loadClaims(db, "c.item_id = ? AND c.status NOT IN ('rejected','obsolete')", [itemId]);
  const goneIds = new Set(await goneClaims(db, itemId));
  const gone = own.filter((c) => goneIds.has(c.id));
  const fresh = own.filter((c) => !alreadyJudged.includes(c.id) && !goneIds.has(c.id));
  const known = await loadClaims(db, "c.item_id <> ? AND c.status NOT IN ('rejected','obsolete')", [itemId]);
  const byId = new Map([...fresh, ...gone, ...known].map((c) => [c.id, c]));
  // Analyse reprise (limite d'abonnement, coupure) : une paire déjà jugée garde sa relation, que l'utilisateur a pu arbitrer depuis.
  const relations = await db.all("SELECT from_id, to_id, type, evidence FROM claim_relation", []);
  const stored = new Map(relations.map((r) => [`${r.from_id} ${r.to_id}`, { relation: r.type as Judgement["relation"], evidence: (r.evidence as string) ?? "" }]));
  type Pair = { old: Row; fresh: Row };
  const isStored = (p: Pair) => stored.has(`${p.fresh.id} ${p.old.id}`);
  const judge = (list: Pair[]) => judgePairs(list.filter((p) => !isStored(p)), deps);

  const perClaim = Math.max(1, Math.min(5, Math.floor(MAX_PAIRS / (fresh.length || 1))));

  // Page modifiée : ce qu'elle ne dit plus, comparé à ce qu'elle dit maintenant (l'ordre est certain). Jugé en premier :
  // une redite est fusionnée avant que la nouvelle affirmation ait la moindre autre relation.
  const revisions = fresh.flatMap((f) => nearbyClaims({ ...f, itemId: "" }, gone).map((o) => ({ old: byId.get(o.id)!, fresh: f })));
  const first = await judge(revisions);
  const merged = new Set<string>();
  const kept = new Set<string>();
  for (const { newId, oldId, judgement } of first.judged) {
    if (judgement.relation !== "same" || merged.has(newId)) continue;
    if (!(await keepOld(db, oldId, newId))) continue;
    merged.add(newId);
    kept.add(oldId);
  }

  const others: Pair[] = fresh.filter((f) => !merged.has(f.id)).flatMap((f) => nearbyClaims(f, known, perClaim).map((o) => {
    const { earlier, later } = byDate(byId.get(o.id)!, f);
    return { old: earlier, fresh: later };
  }));
  const second = first.rateLimited ? { judged: [], failed: [], usage: [], rateLimited: first.rateLimited } : await judge(others);
  const pairs = [...revisions, ...others];
  const again = pairs.filter(isStored).map((p) => ({ newId: p.fresh.id, oldId: p.old.id, judgement: stored.get(`${p.fresh.id} ${p.old.id}`)! }));
  const judged = [...first.judged, ...second.judged];
  const failed = [...first.failed, ...second.failed];
  const usage = [...first.usage, ...second.usage];
  const { rateLimited } = second;
  let changes = 0;
  for (const { newId, oldId, judgement } of [...again, ...judged]) {
    // Fusionnée, ou ancienne dont la page dit toujours la même chose : rien à mettre en cause.
    if (merged.has(newId) || (kept.has(oldId) && byId.get(newId)!.itemId === itemId)) continue;
    const n = byId.get(newId)!;
    const o = byId.get(oldId)!;
    // Audit B10 : sans les deux dates de publication, on ne sait pas laquelle est la plus récente ;
    // l'éditeur peut alors contester, pas rendre obsolète.
    // Entre deux versions d'une même page, l'ordre est connu sans dates, et seule l'ancienne version est mise en cause.
    const revision = goneIds.has(oldId) && n.itemId === o.itemId;
    // De même quand la page de la plus récente ne la dit plus : la date de la page est celle de sa dernière version, pas de cette affirmation.
    const dated = n.published && o.published && !(n.trust === "A" && n.itemId !== itemId && (await goneClaims(db, n.itemId)).includes(n.id));
    const laterTrust = !revision && n.trust === "A" && !dated ? "B" : n.trust;
    const d = decide(judgement.relation, laterTrust, o.trust);
    if (revision) delete d.newStatus;
    if (!d.stored) continue;
    // L'utilisateur a pu supprimer un des deux contenus pendant l'appel : les autres paires, déjà payées, restent à enregistrer.
    if ((await db.all("SELECT id FROM claim WHERE id IN (?, ?)", [newId, oldId])).length < 2) continue;
    await db.run("INSERT OR IGNORE INTO claim_relation (from_id, to_id, type, evidence) VALUES (?,?,?,?)",
      [newId, oldId, d.stored, judgement.relation === "same" ? SAME_MARK + judgement.evidence : judgement.evidence]);
    if (d.newStatus && n.status !== d.newStatus) {
      await setStatus(db, n.id, n.status, d.newStatus, "source", deps);
      n.status = d.newStatus;
      changes++;
    }
    if (d.oldStatus && o.status !== d.oldStatus) {
      await setStatus(db, o.id, o.status, d.oldStatus, "source", deps);
      if (d.supersede) await db.run("UPDATE claim SET superseded_by = ? WHERE id = ?", [n.id, o.id]);
      o.status = d.oldStatus;
      changes++;
    }
  }
  changes += await corroborate(db, fresh.filter((c) => !merged.has(c.id)).map((c) => c.id), deps);
  return { pairs: pairs.length, judged: again.length + judged.length, failed, changes, usage, rateLimited };
}

/** Annule un changement de statut : restaure l'état précédent, journalise l'annulation. */
export async function undoStatusEvent(db: SqlDb, eventId: string, deps: StatusDeps): Promise<boolean> {
  const ev = (await db.all("SELECT claim_id, old_status, new_status, undoable FROM claim_event WHERE id = ?", [eventId]))[0];
  if (!ev || !ev.undoable || !ev.old_status) return false;
  const claimId = ev.claim_id as string;
  const current = (await db.all("SELECT status FROM claim WHERE id = ?", [claimId]))[0]?.status as ClaimStatus | undefined;
  if (!current || current !== ev.new_status) return false;
  await db.run("UPDATE claim_event SET undoable = 0 WHERE id = ?", [eventId]);
  if (ev.new_status === "obsolete") await db.run("UPDATE claim SET superseded_by = NULL WHERE id = ?", [claimId]);
  await setStatus(db, claimId, current, ev.old_status as ClaimStatus, "arbitration", deps, false);
  return true;
}
