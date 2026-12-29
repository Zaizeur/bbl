import { bareQuote, normalizeForQuote } from "@bbl/import";
import { culprits } from "./changes";
import type { Course, Passage } from "./course";
import { excludedClaims, isUsable, type Dossier } from "./dossier";
import { isUnsafe } from "./lessons";

/** Texte de la source gardé de chaque côté d'une citation. */
const AROUND = 300;

/** Ce qu'on accepte d'ajouter à un bout de voisinage pour ne pas couper une ligne en deux. */
const TO_LINE_END = 200;

/**
 * Passages de la source entre les positions [from, to[ de son texte aplati (`normalizeForQuote`), avec ses retours à la
 * ligne et son indentation d'origine, pour que le code reste du code. Les lignes entamées sont complétées si elles sont
 * courtes, puis les passages qui se touchent sont réunis.
 */
function sliceSource(source: string, spans: [number, number][]): string {
  const raw = source.normalize("NFC").trim();
  // Une position du texte aplati = un caractère, ou une suite de blancs réduite à une espace.
  const starts = Array.from(raw.matchAll(/\s+|\S/g), (m) => m.index);
  const merged: [number, number][] = [];
  for (const [from, to] of [...spans].sort((x, y) => x[0] - y[0])) {
    let [a, b] = [starts[from] ?? raw.length, starts[to] ?? raw.length];
    const line = raw.lastIndexOf("\n", a - 1) + 1;
    if (a - line <= TO_LINE_END) a = line;
    const next = raw.indexOf("\n", b - 1);
    const end = next < 0 ? raw.length : next;
    if (end - b <= TO_LINE_END) b = Math.max(b, end);
    const last = merged.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  return merged.map(([a, b]) => raw.slice(a, b).trimEnd()).join("\n[…]\n");
}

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
    });
    return claims.some((c) => c.itemId === item.id) ? [{ ...item, text: sliceSource(item.text, spans) }] : [];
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
