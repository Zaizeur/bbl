import { sameGroup, setStatus, settle, type StatusDeps } from "@bbl/import";
import type { ClaimStatus } from "@bbl/contracts";
import type { Db } from "../queue/task-queue";
import { retireSkill } from "../tree/skill-edit";

const CLAIMS = "SELECT id FROM claim WHERE item_id = ?";

/*
 * Pas de transaction à travers tauri-plugin-sql : le contenu est effacé en dernier,
 * pour qu'une suppression coupée reste visible et puisse être relancée.
 */

/** Supprime un contenu importé, ou un lien abandonné (identifié par sa tâche). Ne s'annule pas. */
export async function deleteImport(db: Db, id: string, deps: StatusDeps): Promise<void> {
  const [item] = await db.all<{ url: string | null; sourceId: string }>(
    "SELECT canonical_url AS url, source_id AS sourceId FROM knowledge_item WHERE id = ?", [id]);
  if (!item) {
    // Image pas encore lue : seule sa tâche la porte. Même ordre que plus bas, la file peut la démarrer à tout moment.
    await db.run("DELETE FROM task_queue WHERE id = ? AND kind = 'transcribe' AND status <> 'running'", [id]);
    if ((await db.all("SELECT 1 FROM task_queue WHERE id = ? AND kind = 'transcribe'", [id])).length > 0) {
      throw new Error("Claude lit cette image : réessaie quand c'est fini.");
    }
    const [link] = await db.all<{ url: string }>("SELECT json_extract(payload, '$.url') AS url FROM task_queue WHERE id = ? AND kind = 'import'", [id]);
    if (link) await db.run("DELETE FROM task_queue WHERE kind = 'import' AND status = 'failed' AND json_extract(payload, '$.url') = ?", [link.url]);
    return;
  }
  // La file peut démarrer une analyse à tout moment : on retire d'abord ce qui n'est pas parti, puis on regarde ce qui reste.
  const OF_ITEM = "FROM task_queue WHERE kind = 'classify' AND json_extract(payload, '$.itemId') = ?";
  await db.run(`DELETE ${OF_ITEM} AND status <> 'running'`, [id]);
  if ((await db.all(`SELECT 1 ${OF_ITEM}`, [id])).length > 0) throw new Error("Claude analyse ce contenu : réessaie quand c'est fini.");
  if (item.url) await db.run("DELETE FROM task_queue WHERE kind = 'import' AND json_extract(payload, '$.url') = ?", [item.url]);

  const skills = await db.all<{ id: string }>(`SELECT DISTINCT skill_id AS id FROM skill_claim WHERE claim_id IN (${CLAIMS})`, [id]);

  // Ce que ce contenu remplaçait retrouve le statut qu'il avait avant.
  type Claim = { id: string; status: ClaimStatus };
  const replaced = await db.all<Claim>(`SELECT id, status FROM claim WHERE item_id <> ? AND superseded_by IN (${CLAIMS})`, [id, id]);
  // De même pour ce qui avait perdu un arbitrage contre lui, avec ce qui redit la même chose, sauf si un autre contenu le contredit encore.
  const RIVAL = `SELECT 1 FROM claim_relation r JOIN claim o ON o.id = CASE WHEN r.from_id = claim.id THEN r.to_id ELSE r.from_id END
    WHERE claim.id IN (r.from_id, r.to_id) AND r.type IN ('contradicts','replaces') AND o.status NOT IN ('rejected','obsolete')`;
  const LOST = `SELECT id, status FROM claim WHERE item_id <> ? AND status = 'rejected' AND superseded_by IS NULL
    AND NOT EXISTS (${RIVAL} AND o.item_id <> ?)`;
  const lost = new Map<string, Claim>();
  for (const c of await db.all<Claim>(`${LOST} AND EXISTS (${RIVAL} AND o.item_id = ?)`, [id, id, id])) {
    for (const same of await sameGroup(db, c.id)) {
      for (const twin of await db.all<Claim>(`${LOST} AND id = ?`, [id, id, same])) lost.set(twin.id, twin);
    }
  }
  replaced.push(...lost.values());
  for (const c of replaced) {
    const [event] = await db.all<{ old: ClaimStatus | null; cause: string }>(
      "SELECT old_status AS old, cause FROM claim_event WHERE claim_id = ? AND new_status = ? ORDER BY at DESC, rowid DESC LIMIT 1", [c.id, c.status]);
    // Démenti par une page officielle (Vérificateur web) : cette preuve ne vient pas du contenu supprimé.
    if (event?.cause !== "verification") await setStatus(db, c.id, c.status, event?.old ?? "current", "arbitration", deps, false);
    await db.run("UPDATE claim SET superseded_by = NULL WHERE id = ?", [c.id]);
  }

  await db.run(`DELETE FROM claim_relation WHERE from_id IN (${CLAIMS}) OR to_id IN (${CLAIMS})`, [id, id]);
  // Une contestation sans plus de contradicteur tombe.
  for (const c of await db.all<{ id: string }>("SELECT id FROM claim WHERE status = 'contested' AND item_id <> ?", [id])) {
    await settle(db, c.id, deps, () => {});
  }

  await db.run(`DELETE FROM skill_claim WHERE claim_id IN (${CLAIMS})`, [id]);
  await db.run(`DELETE FROM claim_event WHERE claim_id IN (${CLAIMS})`, [id]);
  await db.run("UPDATE claim SET superseded_by = NULL WHERE item_id = ?", [id]);
  await db.run("DELETE FROM claim WHERE item_id = ?", [id]);
  for (const skill of skills) if (await isBare(db, skill.id)) await retireSkill(db, skill.id);

  // Index FTS « content » : la ligne se retire avec les valeurs indexées à l'insertion (résumé vide).
  await db.run("INSERT INTO knowledge_item_fts (knowledge_item_fts, rowid, title, text, summary) SELECT 'delete', rowid, title, text, NULL FROM knowledge_item WHERE id = ?", [id]);
  await db.run("DELETE FROM knowledge_item WHERE id = ?", [id]);
  await db.run("DELETE FROM source WHERE id = ? AND NOT EXISTS (SELECT 1 FROM knowledge_item WHERE source_id = source.id)", [item.sourceId]);
}

/** Compétence sans affirmation, sans rien d'appris ni d'écrit, et sans travail en attente. */
async function isBare(db: Db, skillId: string): Promise<boolean> {
  const tables = ["skill_claim", "lesson", "practice_project", "review_card", "mastery"];
  const used = tables.map((t) => `EXISTS (SELECT 1 FROM ${t} WHERE skill_id = ?1)`).join(" OR ");
  const [row] = await db.all<{ used: number }>(
    `SELECT ${used} OR EXISTS (SELECT 1 FROM task_queue WHERE status <> 'done' AND json_extract(payload, '$.skillId') = ?1) AS used`, [skillId]);
  return !row!.used;
}
