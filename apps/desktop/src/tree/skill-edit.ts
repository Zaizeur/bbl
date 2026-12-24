import type { Db } from "../queue/task-queue";

/*
 * Pas de transaction possible à travers tauri-plugin-sql : on recopie d'abord, on efface ensuite,
 * et chaque étape peut être rejouée si l'app est coupée au milieu.
 * Sources, contenus et affirmations ne sont jamais touchés.
 */

/** Retire une compétence de l'arbre, avec sa progression, ses cours et ses révisions. */
export async function retireSkill(db: Db, id: string): Promise<void> {
  await db.run("DELETE FROM quiz_attempt WHERE lesson_id IN (SELECT id FROM lesson WHERE skill_id = ?)", [id]);
  await db.run("DELETE FROM lesson WHERE skill_id = ?", [id]);
  await db.run("DELETE FROM review_card WHERE skill_id = ?", [id]);
  await db.run("DELETE FROM mastery WHERE skill_id = ?", [id]);
  await db.run("DELETE FROM skill_edge WHERE from_id = ? OR to_id = ?", [id, id]);
  await db.run("DELETE FROM skill_claim WHERE skill_id = ?", [id]);
  await db.run("DELETE FROM skill WHERE id = ?", [id]);
}

/**
 * Fond `from` dans `into` : affirmations, liens, cours et révisions passent à `into`.
 * La progression de `into` reste la sienne ; réussir `from` ne valide pas la compétence élargie.
 */
export async function mergeSkill(db: Db, from: string, into: string): Promise<void> {
  if (from === into) return;
  // Sans cette vérification, une destination disparue ferait perdre les rattachements.
  const found = await db.all("SELECT id FROM skill WHERE id IN (?, ?)", [from, into]);
  if (found.length !== 2) throw new Error("Compétence introuvable : recharge l'arbre.");
  await db.run("INSERT OR IGNORE INTO skill_claim (skill_id, claim_id, weight) SELECT ?, claim_id, weight FROM skill_claim WHERE skill_id = ?", [into, from]);
  await db.run("INSERT OR IGNORE INTO skill_edge (from_id, to_id, type) SELECT ?, to_id, type FROM skill_edge WHERE from_id = ? AND to_id <> ?", [into, from, into]);
  await db.run("INSERT OR IGNORE INTO skill_edge (from_id, to_id, type) SELECT from_id, ?, type FROM skill_edge WHERE to_id = ? AND from_id <> ?", [into, from, into]);
  await db.run("INSERT OR IGNORE INTO mastery (skill_id, started_at) SELECT ?, started_at FROM mastery WHERE skill_id = ? AND started_at IS NOT NULL", [into, from]);
  await db.run("UPDATE review_card SET skill_id = ? WHERE skill_id = ?", [into, from]);
  // Le cours ne couvre pas les affirmations reçues : il est à régénérer.
  await db.run("UPDATE lesson SET skill_id = ?, stale = 1 WHERE skill_id = ?", [into, from]);
  await retireSkill(db, from);
}
