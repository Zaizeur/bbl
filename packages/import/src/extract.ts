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

/** Date affichée sous le titre des articles d'openai.com, qui n'ont ni balise meta ni `<time>` à eux. */
function openaiHeroDate(doc: Document): string | null {
  const text = doc.querySelector('[data-article-hero-copy-region="meta"] p')?.textContent?.trim() ?? "";
  return /^[A-Z][a-z]+ \d{1,2}, \d{4}$/.test(text) ? `${text} UTC` : null;
}

/**
 * Premier `<time>` qui date la page elle-même : ni menu, ni marge, ni pied du site, ni carte vers un autre article
 * (un lien qui contient autre chose que la date).
 */
function ownTime(doc: Document): string | null {
  const own = Array.from(doc.querySelectorAll("time[datetime]")).find((t) => {
    // Le pied d'un article peut le dater ; celui du site, non.
    const footer = t.closest("footer");
    if (t.closest("nav, aside") || (footer && !footer.closest("article, main"))) return false;
    const link = t.closest("a[href]");
    return !link || link.textContent?.trim() === t.textContent?.trim();
  });
  return own?.getAttribute("datetime") ?? null;
}

/** Contenu qui montre un tableau de mise en page (tout l'article dans une case) plutôt que de données. */
const LAYOUT = "table, pre, ul, ol, blockquote, h1, h2, h3, h4, h5, h6";

/** Une ligne de tableau par ligne de texte, cases séparées par « | » : collées, un prix ou une limite ne se lit plus. */
function flattenRows(box: Element): void {
  box.querySelectorAll("tr").forEach((row) => {
    const cells = Array.from(row.children).filter((c) => /^t[dh]$/i.test(c.tagName));
    if (cells.length < 2 || row.querySelector(LAYOUT)) return;
    row.querySelectorAll("p, div, br").forEach((el) => el.append(" "));
    row.textContent = cells.map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim()).join(" | ");
  });
}

/** Vrai si seuls les espaces et les séparateurs de cases diffèrent : la page n'a pas changé, sa mise en texte si. */
export function sameWords(a: string, b: string): boolean {
  const bare = (s: string) => s.replace(/[\s|]+/g, "");
  return bare(a) === bare(b);
}

/**
 * Extraction locale façon « mode lecture » (Readability). `doc` vient de DOMParser dans l'app,
 * de jsdom en test ; il est modifié sur place.
 */
export function extractArticle(doc: Document): Extracted | null {
  const meta = (sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content ?? null;
  const published = meta('meta[property="article:published_time"]') ?? meta('meta[name="date"]')
    ?? openaiHeroDate(doc) ?? ownTime(doc);
  const article = new Readability(doc).parse();
  if (!article?.content) return null;
  // Un saut de ligne après chaque bloc, sinon textContent colle les paragraphes. `doc` est inerte (DOMParser).
  const box = doc.createElement("div");
  box.innerHTML = article.content;
  flattenRows(box);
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
