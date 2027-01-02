import { bareQuote, normalizeForQuote } from "@bbl/import";

/** Ce qu'on accepte d'ajouter à un bout de voisinage pour ne pas couper une ligne en deux. */
const TO_LINE_END = 200;
/** Début d'une longue source toujours transmis : il dit de quoi elle parle. */
const HEAD = 1500;

/**
 * Découpe une source : rend ses passages entre les positions [from, to[ de son texte aplati (`normalizeForQuote`), avec ses
 * retours à la ligne et son indentation d'origine, pour que le code reste du code. Les lignes entamées sont complétées si
 * elles sont courtes, puis les passages qui se touchent sont réunis.
 */
export function sourceSlicer(source: string): (spans: [number, number][]) => string {
  const raw = source.normalize("NFC").trim();
  // Une position du texte aplati = un caractère, ou une suite de blancs réduite à une espace.
  const starts = Array.from(raw.matchAll(/\s+|\S/g), (m) => m.index);
  return (spans) => {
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
  };
}

/**
 * Ce qui tient dans `room` caractères d'une source lue par parties : son début, puis autant de texte que possible autour de
 * chaque citation. Couper après le début laisserait la plupart des affirmations sans leur contexte ni leur code.
 */
export function excerptAround(source: string, quotes: string[], room: number): string {
  const text = normalizeForQuote(source);
  const found = quotes.flatMap((q) => {
    const quote = bareQuote(q);
    const at = text.indexOf(quote);
    return at < 0 ? [] : [[at, at + quote.length] as const];
  });
  const slice = sourceSlicer(source);
  const around = (n: number) =>
    slice([[0, Math.min(HEAD, room)], ...found.map(([a, b]): [number, number] => [Math.max(0, a - n), Math.min(text.length, b + n)])]);
  let best = around(0);
  // Trop de citations pour la place : comme avant, le début seul.
  if (best.length > room) return source.slice(0, room);
  for (let [low, high] = [0, room]; high - low > 50;) {
    const n = Math.floor((low + high) / 2);
    const tried = around(n);
    if (tried.length <= room) [low, best] = [n, tried];
    else high = n;
  }
  return best;
}
