import { tokens } from "../simhash";

export interface ClaimRef {
  id: string;
  itemId: string;
  text: string;
  product: string | null;
}

/** Mots vides ignorés pour comparer deux affirmations. */
const STOP = new Set("le la les un une des de du et ou en au aux est sont pour par sur dans avec que qui the a an of to and or is are in on for with".split(" "));

/** Mots utiles d'une affirmation, pour mesurer un recouvrement. */
export const bag = (t: string) => new Set(tokens(t).filter((w) => !STOP.has(w)));

/** Part de mots communs, de 0 à 1. */
export function overlap(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

/** Les `max` paires les plus proches, dans leur ordre d'origine : le même choix à chaque reprise. */
export function closestPairs<P extends { old: { text: string }; fresh: { text: string } }>(pairs: P[], max: number): P[] {
  if (pairs.length <= max) return pairs;
  const near = new Map(pairs.map((p) => [p, overlap(bag(p.old.text), bag(p.fresh.text))]));
  const kept = new Set([...pairs].sort((x, y) => near.get(y)! - near.get(x)!).slice(0, max));
  return pairs.filter((p) => kept.has(p));
}

/**
 * Paires proches (code, gratuit) : autre contenu, recouvrement de mots suffisant, k meilleures.
 * Pas de filtre sur le produit : les noms varient (« Claude », « Claude Code », « Claude Opus 5.6 ») et le filtre
 * faisait manquer de vraies contradictions (audit du 22 déc.). Le Juge écarte les paires sans rapport.
 */
export function nearbyClaims(fresh: ClaimRef, known: ClaimRef[], k = 5, minJaccard = 0.2): ClaimRef[] {
  const a = bag(fresh.text);
  return known
    .filter((c) => c.itemId !== fresh.itemId)
    .map((c) => ({ c, j: overlap(a, bag(c.text)) }))
    .filter((x) => x.j >= minJaccard)
    .sort((x, y) => y.j - x.j)
    .slice(0, k)
    .map((x) => x.c);
}
