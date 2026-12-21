import { tokens } from "../simhash";

export interface ClaimRef {
  id: string;
  itemId: string;
  text: string;
  product: string | null;
}

/** Mots vides ignorés pour comparer deux affirmations. */
const STOP = new Set("le la les un une des de du et ou en au aux est sont pour par sur dans avec que qui the a an of to and or is are in on for with".split(" "));

const bag = (t: string) => new Set(tokens(t).filter((w) => !STOP.has(w)));

/** Paires proches (code, gratuit) : même produit, recouvrement de mots suffisant, k meilleures. */
export function nearbyClaims(fresh: ClaimRef, known: ClaimRef[], k = 5, minJaccard = 0.2): ClaimRef[] {
  const a = bag(fresh.text);
  const p = fresh.product?.toLowerCase() ?? null;
  return known
    .filter((c) => c.itemId !== fresh.itemId && (c.product?.toLowerCase() ?? null) === p)
    .map((c) => {
      const b = bag(c.text);
      let inter = 0;
      for (const w of a) if (b.has(w)) inter++;
      return { c, j: inter / (a.size + b.size - inter || 1) };
    })
    .filter((x) => x.j >= minJaccard)
    .sort((x, y) => y.j - x.j)
    .slice(0, k)
    .map((x) => x.c);
}
