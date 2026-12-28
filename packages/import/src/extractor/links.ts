import type { SqlDb } from "../repo";
import type { ExtractorOutput } from "./schema";

const MAX_LINKS = 2;

/** Lien vu depuis une compétence : l'autre vient avant, vient après, ou est voisine. */
export type LinkRelation = ExtractorOutput["links"][number]["relation"];

/** Sens et type de l'arête. Un prérequis va de la compétence à apprendre d'abord vers celle qu'elle débloque. */
function edgeOf(self: string, other: string, relation: LinkRelation): [from: string, to: string, type: string] {
  const [from, to] = relation === "needed_first" ? [other, self] : [self, other];
  return [from, to, relation === "neighbor" ? "neighbor" : "prerequisite"];
}

/** Retient que ces deux compétences ne doivent plus être reliées sans l'utilisateur : ni par un import, ni par une proposition. */
export async function refuseLink(db: SqlDb, one: string, other: string): Promise<void> {
  await db.run("INSERT OR IGNORE INTO skill_link_refused (a_id, b_id, refused_at) VALUES (min(?, ?), max(?, ?), ?)",
    [one, other, one, other, new Date().toISOString()]);
}

/**
 * Lien posé, corrigé ou retiré (`null`) à la main entre deux compétences : il remplace celui qu'elles avaient.
 * Refuse une boucle de prérequis. `replace` à faux : refuse aussi de toucher à un lien déjà là (posé par un import entre-temps).
 * Un lien retiré est aussi refusé pour la suite ; le reposer à la main lève ce refus.
 */
export async function setLink(db: SqlDb, self: string, other: string, relation: LinkRelation | null, replace = true): Promise<void> {
  if (self === other) throw new Error("Une compétence ne se relie pas à elle-même.");
  const found = await db.all("SELECT id FROM skill WHERE id IN (?, ?)", [self, other]);
  if (found.length !== 2) throw new Error("Compétence introuvable : recharge l'arbre.");
  const pair = `type IN ('prerequisite','neighbor') AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))`;
  const ends = [self, other, other, self];
  if (!relation) {
    await refuseLink(db, self, other);
    await db.run(`DELETE FROM skill_edge WHERE ${pair}`, ends);
    return;
  }
  if (!replace && (await db.all(`SELECT 1 AS n FROM skill_edge WHERE ${pair}`, ends)).length > 0) {
    throw new Error("Ces deux compétences ont été reliées entre-temps : lien existant gardé.");
  }
  const [from, to, type] = edgeOf(self, other, relation);
  // Le lien actuel de la paire va disparaître : il ne compte pas dans la recherche de boucle.
  if (type === "prerequisite" && (await leadsTo(db, to, from, [from, to]))) {
    throw new Error("Lien impossible : d'autres prérequis mènent déjà dans l'autre sens, cela ferait une boucle.");
  }
  // Corriger en une seule instruction : coupée au milieu, la paire ne reste ni sans lien, ni avec deux liens contraires.
  await db.run(`UPDATE OR REPLACE skill_edge SET from_id = ?, to_id = ?, type = ? WHERE ${pair}`, [from, to, type, ...ends]);
  await db.run("INSERT OR IGNORE INTO skill_edge (from_id, to_id, type) VALUES (?,?,?)", [from, to, type]);
  await db.run("DELETE FROM skill_link_refused WHERE a_id = min(?, ?) AND b_id = max(?, ?)", [self, other, self, other]);
}

/**
 * Relie la compétence `slug` à d'autres déjà dans l'arbre. Le modèle propose, le code tranche :
 * compétences existantes seulement, un seul lien par paire (le premier reste), jamais de boucle de prérequis,
 * jamais une paire que l'utilisateur a refusée.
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
      if ((await db.all("SELECT 1 AS n FROM skill_link_refused WHERE a_id = min(?, ?) AND b_id = max(?, ?)", [self, other, self, other])).length > 0) continue;
      const [from, to, type] = edgeOf(self, other, link.relation);
      if (type === "prerequisite" && (await leadsTo(db, to, from))) continue;
      await db.run("INSERT OR IGNORE INTO skill_edge (from_id, to_id, type) VALUES (?,?,?)", [from, to, type]);
    }
    kept++;
  }
}

/** Vrai si une chaîne de prérequis mène de `start` à `end`, sans passer par les arêtes directes entre les deux `ignored`. */
async function leadsTo(db: SqlDb, start: string, end: string, ignored: [string, string] = ["", ""]): Promise<boolean> {
  const [a, b] = ignored;
  const rows = await db.all(
    `WITH RECURSIVE r(id) AS (
       SELECT ? UNION SELECT e.to_id FROM skill_edge e JOIN r ON e.from_id = r.id
       WHERE e.type = 'prerequisite' AND NOT ((e.from_id = ? AND e.to_id = ?) OR (e.from_id = ? AND e.to_id = ?))
     ) SELECT 1 AS n FROM r WHERE id = ? LIMIT 1`, [start, a, b, b, a, end]);
  return rows.length > 0;
}
