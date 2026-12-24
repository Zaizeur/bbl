import type { ClaimStatus } from "@bbl/contracts";
import type { SqlDb } from "../repo";
import { setStatus, type StatusDeps } from "./apply";
import { SAME_MARK } from "./corroborate";

export type Choice = "keep_old" | "adopt_new" | "both";

export interface ConflictSide {
  id: string;
  text: string;
  quote: string;
  status: ClaimStatus;
  product: string | null;
  title: string;
  domain: string | null;
  publishedAt: string | null;
}

export interface Conflict {
  old: ConflictSide;
  fresh: ConflictSide;
}

const OPEN = "r.type IN ('contradicts','replaces') AND a.status NOT IN ('rejected','obsolete') AND b.status NOT IN ('rejected','obsolete')";

const SIDE = (c: string, k: string, s: string, p: string) =>
  `${c}.id AS ${p}id, ${c}.text AS ${p}text, ${c}.quote AS ${p}quote, ${c}.status AS ${p}status, ${c}.product AS ${p}product, ${k}.title AS ${p}title, ${s}.domain AS ${p}domain, ${k}.published_at AS ${p}date`;

/** File « À arbitrer » : contradictions dont au moins un côté reste contesté. */
export async function listConflicts(db: SqlDb): Promise<Conflict[]> {
  const rows = await db.all(
    `SELECT DISTINCT ${SIDE("b", "kb", "sb", "o_")}, ${SIDE("a", "ka", "sa", "n_")}
     FROM claim_relation r
     JOIN claim a ON a.id = r.from_id JOIN knowledge_item ka ON ka.id = a.item_id JOIN source sa ON sa.id = ka.source_id
     JOIN claim b ON b.id = r.to_id JOIN knowledge_item kb ON kb.id = b.item_id JOIN source sb ON sb.id = kb.source_id
     WHERE ${OPEN} AND (a.status = 'contested' OR b.status = 'contested')`, []);
  const side = (r: Record<string, unknown>, p: string): ConflictSide => ({
    id: r[`${p}id`] as string, text: r[`${p}text`] as string, quote: r[`${p}quote`] as string, status: r[`${p}status`] as ClaimStatus, product: (r[`${p}product`] as string) ?? null,
    title: r[`${p}title`] as string, domain: (r[`${p}domain`] as string) ?? null, publishedAt: (r[`${p}date`] as string) ?? null,
  });
  return rows.map((r) => ({ old: side(r, "o_"), fresh: side(r, "n_") }));
}

/** Une affirmation contestée sans plus aucune contradiction ouverte redevient actuelle. */
export async function settle(db: SqlDb, claimId: string, deps: StatusDeps, log: (id: string, from: ClaimStatus, to: ClaimStatus) => void) {
  const status = (await db.all("SELECT status FROM claim WHERE id = ?", [claimId]))[0]?.status as ClaimStatus | undefined;
  if (status !== "contested") return;
  const open = await db.all(
    `SELECT 1 FROM claim_relation r JOIN claim a ON a.id = r.from_id JOIN claim b ON b.id = r.to_id
     WHERE ${OPEN} AND (r.from_id = ? OR r.to_id = ?) LIMIT 1`, [claimId, claimId]);
  if (open.length > 0) return;
  await setStatus(db, claimId, status, "current", "arbitration", deps);
  log(claimId, status, "current");
}

/** L'affirmation et toutes celles qui disent la même chose. */
export async function sameGroup(db: SqlDb, claimId: string): Promise<string[]> {
  const same = await db.all("SELECT from_id, to_id FROM claim_relation WHERE type = 'refines' AND substr(evidence, 1, ?) = ?", [SAME_MARK.length, SAME_MARK]);
  const seen = new Set([claimId]);
  for (const x of seen) {
    for (const r of same) {
      if (r.from_id === x) seen.add(r.to_id as string);
      if (r.to_id === x) seen.add(r.from_id as string);
    }
  }
  return [...seen];
}

/**
 * Applique le choix de l'utilisateur. L'affirmation écartée passe « rejected » (réversible), jamais « obsolete » :
 * ce statut reste réservé aux sources officielles. Avec `proof` (page officielle vérifiée), l'ancienne affirmation
 * démentie passe « obsolete » et la preuve est gardée sur la relation. Rend la fonction d'annulation.
 */
export async function arbitrate(db: SqlDb, oldId: string, freshId: string, choice: Choice, deps: StatusDeps,
  proof?: { url: string; quote: string }): Promise<() => Promise<void>> {
  const cause = proof ? "verification" : "arbitration";
  const evidence = proof ? `Vérifié sur la source officielle : ${proof.url} « ${proof.quote} »` : null;
  const changes: { id: string; from: ClaimStatus; to: ClaimStatus }[] = [];
  const log = (id: string, from: ClaimStatus, to: ClaimStatus) => changes.push({ id, from, to });
  const removed = await db.all(
    "SELECT from_id, to_id, type, evidence FROM claim_relation WHERE type IN ('contradicts','replaces') AND from_id = ? AND to_id = ?", [freshId, oldId]);
  if (removed.length === 0) return async () => {};
  let added = false;
  const refined = ((await db.all("SELECT evidence FROM claim_relation WHERE type = 'refines' AND from_id = ? AND to_id = ?", [freshId, oldId]))[0]?.evidence as string | null) ?? null;
  const superseded: string[] = [];

  if (choice === "both") {
    await db.run("DELETE FROM claim_relation WHERE type IN ('contradicts','replaces') AND from_id = ? AND to_id = ?", [freshId, oldId]);
    added = (await db.all("SELECT 1 FROM claim_relation WHERE type = 'refines' AND from_id = ? AND to_id = ?", [freshId, oldId])).length === 0;
    if (added) {
      await db.run("INSERT INTO claim_relation (from_id, to_id, type, evidence) VALUES (?,?,'refines',?)", [freshId, oldId, evidence ?? "Arbitrage : les deux sont vraies."]);
    }
    if (!added && proof) {
      // La paire avait déjà une relation « précise » : la preuve s'ajoute à la sienne, marque « même » comprise.
      await db.run("UPDATE claim_relation SET evidence = COALESCE(evidence || ' ', '') || ? WHERE type = 'refines' AND from_id = ? AND to_id = ?", [evidence, freshId, oldId]);
    }
    await settle(db, oldId, deps, log);
    await settle(db, freshId, deps, log);
  } else {
    const [lost, kept] = choice === "keep_old" ? [freshId, oldId] : [oldId, freshId];
    // Ce qui redit l'affirmation écartée est écarté avec elle, sinon les deux versions resteraient actuelles.
    const winners = new Set(await sameGroup(db, kept));
    const losers = (await sameGroup(db, lost)).filter((id) => !winners.has(id));
    for (const id of losers) {
      const status = (await db.all("SELECT status FROM claim WHERE id = ?", [id]))[0]?.status as ClaimStatus | undefined;
      if (!status || status === "rejected" || status === "obsolete") continue;
      // Une affirmation plus récente mais démentie n'a jamais été vraie : « rejected », pas « obsolete ».
      const to = proof && choice === "adopt_new" ? "obsolete" : "rejected";
      await setStatus(db, id, status, to, cause, deps);
      log(id, status, to);
      if (choice === "adopt_new") {
        await db.run("UPDATE claim SET superseded_by = ? WHERE id = ?", [kept, id]);
        superseded.push(id);
      }
    }
    // Tout ce que les affirmations écartées contredisaient peut retrouver son statut.
    for (const id of losers) {
      const partners = await db.all(
        "SELECT from_id AS id FROM claim_relation WHERE to_id = ? AND type <> 'refines' UNION SELECT to_id AS id FROM claim_relation WHERE from_id = ? AND type <> 'refines'", [id, id]);
      for (const p of partners) await settle(db, p.id as string, deps, log);
    }
  }

  if (evidence && choice !== "both") {
    await db.run("UPDATE claim_relation SET evidence = ? WHERE type IN ('contradicts','replaces') AND from_id = ? AND to_id = ?", [evidence, freshId, oldId]);
  }

  return async () => {
    if (proof && choice === "both" && !added) {
      await db.run("UPDATE claim_relation SET evidence = ? WHERE type = 'refines' AND from_id = ? AND to_id = ?", [refined, freshId, oldId]);
    }
    if (evidence && choice !== "both") {
      for (const r of removed) {
        await db.run("UPDATE claim_relation SET evidence = ? WHERE type = ? AND from_id = ? AND to_id = ?",
          [(r.evidence as string) ?? null, r.type as string, r.from_id as string, r.to_id as string]);
      }
    }
    for (const c of changes.reverse()) {
      const now = (await db.all("SELECT status FROM claim WHERE id = ?", [c.id]))[0]?.status;
      if (now === c.to) await setStatus(db, c.id, c.to, c.from, cause, deps, false);
    }
    for (const id of superseded) await db.run("UPDATE claim SET superseded_by = NULL WHERE id = ?", [id]);
    if (added) await db.run("DELETE FROM claim_relation WHERE type = 'refines' AND from_id = ? AND to_id = ?", [freshId, oldId]);
    if (choice === "both") {
      for (const r of removed) {
        await db.run("INSERT OR IGNORE INTO claim_relation (from_id, to_id, type, evidence) VALUES (?,?,?,?)",
          [r.from_id as string, r.to_id as string, r.type as string, (r.evidence as string) ?? null]);
      }
    }
  };
}
