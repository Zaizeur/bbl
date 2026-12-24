import type { SqlDb } from "../repo";
import type { ExtractorOutput } from "./schema";

const MAX_LINKS = 3;

/**
 * Relie la compétence `slug` à d'autres déjà dans l'arbre. Le modèle propose, le code tranche :
 * compétences existantes seulement, un seul lien par paire (le premier reste), jamais de boucle de prérequis.
 * Rejouable.
 */
export async function linkSkill(db: SqlDb, slug: string, links: ExtractorOutput["links"]): Promise<void> {
  const idOf = async (s: string) => (await db.all("SELECT id FROM skill WHERE slug = ?", [s]))[0]?.id as string | undefined;
  const self = await idOf(slug);
  if (!self) return;
  let kept = 0;
  for (const link of links) {
    if (kept === MAX_LINKS) return;
    const other = await idOf(link.slug);
    if (!other || other === self) continue;
    const [linked] = await db.all(
      `SELECT 1 AS n FROM skill_edge WHERE type IN ('prerequisite','neighbor')
       AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))`, [self, other, other, self]);
    if (!linked) {
      // Un prérequis va de la compétence à apprendre d'abord vers celle qu'elle débloque.
      const [from, to] = link.relation === "needed_first" ? [other, self] : [self, other];
      const type = link.relation === "neighbor" ? "neighbor" : "prerequisite";
      if (type === "prerequisite" && (await leadsTo(db, to, from))) continue;
      await db.run("INSERT OR IGNORE INTO skill_edge (from_id, to_id, type) VALUES (?,?,?)", [from, to, type]);
    }
    kept++;
  }
}

/** Vrai si une chaîne de prérequis mène de `start` à `end`. */
async function leadsTo(db: SqlDb, start: string, end: string): Promise<boolean> {
  const rows = await db.all(
    `WITH RECURSIVE r(id) AS (
       SELECT ? UNION SELECT e.to_id FROM skill_edge e JOIN r ON e.from_id = r.id WHERE e.type = 'prerequisite'
     ) SELECT 1 AS n FROM r WHERE id = ? LIMIT 1`, [start, end]);
  return rows.length > 0;
}
