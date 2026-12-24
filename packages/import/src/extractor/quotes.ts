import type { ExtractedClaim } from "./schema";

/** Normalisation tolérée : espaces, apostrophes et guillemets typographiques, tirets. Le reste doit être identique. */
export function normalizeForQuote(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[\u201C\u201D\u00AB\u00BB]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Citation nue : sans les guillemets ni les points de suspension que le modèle ajoute autour. */
export const bareQuote = (s: string) => normalizeForQuote(s).replace(/^["']|["']$/g, "").replace(/(\.\.\.|…)$/, "").trim();

/** Contrôle des citations (code, gratuit) : chaque citation doit exister mot pour mot dans la source. */
export function checkQuotes(sourceText: string, claims: ExtractedClaim[]) {
  const haystack = normalizeForQuote(sourceText);
  const kept: ExtractedClaim[] = [];
  const rejected: ExtractedClaim[] = [];
  for (const c of claims) {
    const q = bareQuote(c.quote);
    (q.length >= 12 && haystack.includes(q) ? kept : rejected).push(c);
  }
  return { kept, rejected };
}
