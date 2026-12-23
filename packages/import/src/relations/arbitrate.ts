import type { ClaimStatus } from "@bbl/contracts";
import type { SqlDb } from "../repo";
import { setStatus, type StatusDeps } from "./apply";

export type Choice = "keep_old" | "adopt_new" | "both";

export interface ConflictSide {
  id: string;
  text: string;
  quote: string;
  status: ClaimStatus;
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
  `${c}.id AS ${p}id, ${c}.text AS ${p}text, ${c}.quote AS ${p}quote, ${c}.status AS ${p}status, ${k}.title AS ${p}title, ${s}.domain AS ${p}domain, ${k}.published_at AS ${p}date`;

/** File « À arbitrer » : contradictions dont au moins un côté reste contesté. */
export async function listConflicts(db: SqlDb): Promise<Conflict[]> {
  const rows = await db.all(
    `SELECT DISTINCT ${SIDE("b", "kb", "sb", "o_")}, ${SIDE("a", "ka", "sa", "n_")}
     FROM claim_relation r
     JOIN claim a ON a.id = r.from_id JOIN knowledge_item ka ON ka.id = a.item_id JOIN source sa ON sa.id = ka.source_id
     JOIN claim b ON b.id = r.to_id JOIN knowledge_item kb ON kb.id = b.item_id JOIN source sb ON sb.id = kb.source_id
     WHERE ${OPEN} AND (a.status = 'contested' OR b.status = 'contested')`, []);
  const side = (r: Record<string, unknown>, p: string): ConflictSide => ({
    id: r[`${p}id`] as string, text: r[`${p}text`] as string, quote: r[`${p}quote`] as string, status: r[`${p}status`] as ClaimStatus,
    title: r[`${p}title`] as string, domain: (r[`${p}domain`] as string) ?? null, publishedAt: (r[`${p}date`] as string) ?? null,
  });
  return rows.map((r) => ({ old: side(r, "o_"), fresh: side(r, "n_") }));
}

/** Une affirmation contestée sans plus aucune contradiction ouverte redevient actuelle. */
async function settle(db: SqlDb, claimId: string, deps: StatusDeps, log: (id: string, from: ClaimStatus, to: ClaimStatus) => void) {
  const status = (await db.all("SELECT status FROM claim WHERE id = ?", [claimId]))[0]?.status as ClaimStatus | undefined;
  if (status !== "contested") return;
  const open = await db.all(
    `SELECT 1 FROM claim_relation r JOIN claim a ON a.id = r.from_id JOIN claim b ON b.id = r.to_id
     WHERE ${OPEN} AND (r.from_id = ? OR r.to_id = ?) LIMIT 1`, [claimId, claimId]);
  if (open.length > 0) return;
  await setStatus(db, claimId, status, "current", "arbitration", deps);
  log(claimId, status, "current");
}

/**
 * Applique le choix de l'utilisateur. L'affirmation écartée passe « rejected » (réversible), jamais « obsolete » :
 * ce statut reste réservé aux sources officielles. Rend la fonction d'annulation.
 */
export async function arbitrate(db: SqlDb, oldId: string, freshId: string, choice: Choice, deps: StatusDeps): Promise<() => Promise<void>> {
  const changes: { id: string; from: ClaimStatus; to: ClaimStatus }[] = [];
  const log = (id: string, from: ClaimStatus, to: ClaimStatus) => changes.push({ id, from, to });
  const removed = await db.all(
    "SELECT from_id, to_id, type, evidence FROM claim_relation WHERE type IN ('contradicts','replaces') AND from_id = ? AND to_id = ?", [freshId, oldId]);
  if (removed.length === 0) return async () => {};
  let added = false;
  let superseded = false;

  if (choice === "both") {
    await db.run("DELETE FROM claim_relation WHERE type IN ('contradicts','replaces') AND from_id = ? AND to_id = ?", [freshId, oldId]);
    added = (await db.all("SELECT 1 FROM claim_relation WHERE type = 'refines' AND from_id = ? AND to_id = ?", [freshId, oldId])).length === 0;
    if (added) {
      await db.run("INSERT INTO claim_relation (from_id, to_id, type, evidence) VALUES (?,?,'refines',?)", [freshId, oldId, "Arbitrage : les deux sont vraies."]);
    }
    await settle(db, oldId, deps, log);
    await settle(db, freshId, deps, log);
  } else {
    const [lost, kept] = choice === "keep_old" ? [freshId, oldId] : [oldId, freshId];
    const status = (await db.all("SELECT status FROM claim WHERE id = ?", [lost]))[0]!.status as ClaimStatus;
    await setStatus(db, lost, status, "rejected", "arbitration", deps);
    log(lost, status, "rejected");
    if (choice === "adopt_new") {
      await db.run("UPDATE claim SET superseded_by = ? WHERE id = ?", [kept, lost]);
      superseded = true;
    }
    // Tout ce que l'affirmation écartée contredisait peut retrouver son statut.
    const partners = await db.all(
      "SELECT from_id AS id FROM claim_relation WHERE to_id = ? AND type <> 'refines' UNION SELECT to_id AS id FROM claim_relation WHERE from_id = ? AND type <> 'refines'", [lost, lost]);
    for (const p of partners) await settle(db, p.id as string, deps, log);
  }

  return async () => {
    for (const c of changes.reverse()) {
      const now = (await db.all("SELECT status FROM claim WHERE id = ?", [c.id]))[0]?.status;
      if (now === c.to) await setStatus(db, c.id, c.to, c.from, "arbitration", deps, false);
    }
    if (superseded) await db.run("UPDATE claim SET superseded_by = NULL WHERE id = ?", [oldId]);
    if (added) await db.run("DELETE FROM claim_relation WHERE type = 'refines' AND from_id = ? AND to_id = ?", [freshId, oldId]);
    if (choice === "both") {
      for (const r of removed) {
        await db.run("INSERT OR IGNORE INTO claim_relation (from_id, to_id, type, evidence) VALUES (?,?,?,?)",
          [r.from_id as string, r.to_id as string, r.type as string, (r.evidence as string) ?? null]);
      }
    }
  };
}
