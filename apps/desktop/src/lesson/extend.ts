import { bareQuote, normalizeForQuote } from "@bbl/import";
import { culprits } from "./changes";
import type { Course, Passage } from "./course";
import { excludedClaims, isUsable, type Dossier } from "./dossier";
import { isUnsafe } from "./lessons";

/** Texte de la source gardé de chaque côté d'une citation. */
const AROUND = 300;

/**
 * Dossier réduit aux points à ajouter : ces affirmations et le voisinage de leur citation dans la source. L'Auteur écrit
 * alors un cours très court, sans redire le reste, avec le même prompt et les mêmes contrôles qu'un cours entier.
 */
export function narrowDossier(d: Dossier, ids: string[]): Dossier {
  const claims = d.claims.filter((c) => ids.includes(c.id) && isUsable(c));
  const items = d.items.flatMap((item) => {
    const text = normalizeForQuote(item.text);
    const spans = claims.filter((c) => c.itemId === item.id).flatMap((c) => {
      const quote = bareQuote(c.quote);
      const at = text.indexOf(quote);
      return at < 0 ? [] : [[Math.max(0, at - AROUND), Math.min(text.length, at + quote.length + AROUND)] as [number, number]];
    }).sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const [from, to] of spans) {
      const last = merged.at(-1);
      if (last && from <= last[1]) last[1] = Math.max(last[1], to);
      else merged.push([from, to]);
    }
    return claims.some((c) => c.itemId === item.id) ? [{ ...item, text: merged.map(([a, b]) => text.slice(a, b)).join("\n[…]\n") }] : [];
  });
  return { ...d, claims: [...claims, ...excludedClaims(d)], items };
}

/** Un ajout, pas un second cours : une partie pour un ou deux points, trois au plus. */
export const maxParts = (d: Dossier) => Math.min(3, Math.ceil(d.claims.filter(isUsable).length / 2));

/** Ajoute au cours les parties écrites sur les points nouveaux. Objectifs, « pourquoi » et passages existants ne bougent pas. */
export function appendParts(course: Course, added: Course, d: Dossier, at: string): Course {
  const date = (list: Passage[]) => list.map((p) => ({ ...p, at }));
  const taken = new Set(course.concept.map((c) => c.heading));
  const concept = added.concept.map((c) => {
    let heading = c.heading;
    for (let n = 2; taken.has(heading); n++) heading = `${c.heading} (${n})`;
    taken.add(heading);
    return { ...c, heading, at, passages: date(c.passages) };
  });
  const proven = (list: Passage[]) => date(list.filter((p) => (p.claimIds.length > 0 || p.quote) && !p.doubt));
  return {
    ...course,
    concept: [...retireFigures(course, d).concept, ...concept],
    beforeAfter: [...course.beforeAfter, ...proven(added.beforeAfter)],
    pitfalls: [...course.pitfalls, ...proven(added.pitfalls)],
    // L'essentiel doit rester court : une ligne par ajout.
    essentials: [...course.essentials, ...proven(added.essentials).slice(0, 1)],
    reviewed: added.reviewed ? course.reviewed : null,
  };
}

/** Les schémas dépassés (pas ceux qu'on conteste encore) ne sont plus signalés ; ils reviennent si leur preuve redevient sûre. */
export const retireFigures = (course: Course, d: Dossier): Course => ({
  ...course, concept: course.concept.map((c) => (c.figure && isUnsafe(c.figure, d) && culprits(c.figure, d).every((x) => x && x.status !== "contested") ? { ...c, figure: { ...c.figure, merged: true } } : c)),
});
