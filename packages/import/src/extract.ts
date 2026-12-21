import { Readability } from "@mozilla/readability";

export interface Extracted {
  title: string;
  author: string | null;
  publishedAt: string | null;
  text: string;
}

/** Texte minimal pour qu'un import soit utile (en caractères). */
export const MIN_TEXT_CHARS = 200;

/** Compacte les espaces en gardant les paragraphes. */
export function cleanText(text: string): string {
  return text.replace(/\r/g, "").replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function isoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Extraction locale façon « mode lecture » (Readability). `doc` vient de DOMParser dans l'app,
 * de jsdom en test ; il est modifié sur place.
 */
export function extractArticle(doc: Document): Extracted | null {
  const meta = (sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content ?? null;
  const published = meta('meta[property="article:published_time"]') ?? meta('meta[name="date"]')
    ?? doc.querySelector("time[datetime]")?.getAttribute("datetime") ?? null;
  const article = new Readability(doc).parse();
  if (!article?.content) return null;
  // Un saut de ligne après chaque bloc, sinon textContent colle les paragraphes. `doc` est inerte (DOMParser).
  const box = doc.createElement("div");
  box.innerHTML = article.content;
  box.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, tr, br, div").forEach((el) => el.append("\n"));
  const text = cleanText(box.textContent ?? "");
  if (text.length < MIN_TEXT_CHARS) return null;
  return {
    title: cleanText(article.title ?? "") || "Sans titre",
    author: article.byline ? cleanText(article.byline) : null,
    publishedAt: isoOrNull(article.publishedTime ?? published),
    text,
  };
}
