import { Readability } from "@mozilla/readability";

export interface Extracted {
  title: string;
  author: string | null;
  publishedAt: string | null;
  text: string;
  /** Blocs de code sortis de leur habillage, absents des lectures faites avant qu'on sache les garder. */
  codes?: string[];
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

/**
 * Vrai si seuls les espaces, les séparateurs de cases ou les blocs de code de `codes` diffèrent :
 * la page n'a pas changé, sa mise en texte si.
 */
export function sameWords(a: string, b: string, codes: string[] = []): boolean {
  const bare = (s: string) => s.replace(/[\s|]+/g, "");
  const prose = (s: string) => codes.reduce((t, c) => t.replace(bare(c), () => ""), bare(s));
  return bare(a) === bare(b) || prose(a) === prose(b);
}

/** Onglet non choisi d'un exemple (le même code dans un autre langage), ou bloc réservé à un autre affichage. */
function isHidden(el: Element): boolean {
  const classes = el.classList;
  return el.hasAttribute("hidden") || /display:\s*none/i.test(el.getAttribute("style") ?? "")
    || (classes.contains("hidden") && !Array.from(classes).some((c) => /:(block|flex|grid|contents|inline)/.test(c)));
}

/** Texte d'un bloc de code, une ligne par ligne, même quand la page numérote les lignes ou les range dans des balises. */
function codeText(pre: Element): string {
  const raw = pre.textContent ?? "";
  if (raw.trim().includes("\n") || pre.children.length < 2) return raw;
  const inner = Array.from(pre.children);
  if (inner.some((c) => /^(code|br)$/i.test(c.tagName))) {
    pre.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    return pre.textContent ?? "";
  }
  // Des morceaux colorés d'une même ligne ne sont pas des lignes : seuls des blocs ou une numérotation complète en font.
  const lines = inner.map((c) => c.textContent ?? "");
  const numbered = lines.every((l, i) => l.trimStart().startsWith(String(i + 1)));
  if (numbered) return lines.map((l, i) => l.trimStart().slice(String(i + 1).length)).join("\n");
  return inner.every((c) => /^(div|p|li)$/i.test(c.tagName) || c.classList.contains("line")) ? lines.join("\n") : raw;
}

/** Tient la place d'une espace de retrait pendant `cleanText` : un caractère qu'aucun texte ne contient. */
const INDENT = "\uFDD0";

/** Garde le retrait des lignes (en Python, il porte le sens), moins celui que toutes partagent. */
function markIndent(code: string): string {
  const lines = code.replace(/\r/g, "").replace(/\t/g, "    ").replace(/\u00a0/g, " ").split("\n");
  const depth = (l: string) => l.length - l.trimStart().length;
  const shared = Math.min(...lines.filter((l) => l.trim()).map(depth));
  return lines.map((l) => (l.trim() ? INDENT.repeat(depth(l) - shared) + l.trimStart() : "")).join("\n");
}

/** Contenu qui n'est pas l'habillage d'un bloc de code. */
const PROSE = "p, ul, ol, table, blockquote, img, h1, h2, h3, h4, h5, h6";
/** Bouton « copier », nom du langage ou du fichier : au-delà, le bloc contient autre chose que son code. */
const MAX_FRAME_CHARS = 80;

/**
 * Sort chaque bloc de code de son habillage (cadre défilant, bouton, onglets) : Readability prend ces cadres pour
 * des éléments de page et les retire avec leur code. Retourne les textes gardés.
 */
function unwrapCode(doc: Document): string[] {
  const kept: string[] = [];
  // D'abord les onglets cachés : ils empêcheraient de reconnaître le cadre du bloc visible.
  for (const pre of Array.from(doc.querySelectorAll("pre"))) {
    for (let el: Element | null = pre; el; el = el.parentElement) {
      if (!isHidden(el)) continue;
      pre.remove();
      break;
    }
  }
  for (const pre of Array.from(doc.querySelectorAll("pre"))) {
    // Un tableau qui met en page du code numéroté garde sa forme, comme un bloc dans un bloc.
    if (!pre.isConnected || pre.closest("table") || pre.parentElement?.closest("pre")) continue;
    const text = codeText(pre);
    if (!text.trim()) continue;
    const size = (el: Element) => (el.textContent ?? "").replace(/\s+/g, "").length;
    const own = size(pre);
    let box: Element = pre;
    for (let up = pre.parentElement; up && !/^(body|main|article|section|li|td|dd|details)$/i.test(up.tagName); up = up.parentElement) {
      if (up.querySelectorAll("pre").length > 1 || up.querySelector(PROSE) || size(up) - own > MAX_FRAME_CHARS) break;
      box = up;
    }
    const clean = doc.createElement("pre");
    clean.textContent = markIndent(text);
    box.replaceWith(clean);
    kept.push(text);
  }
  return kept;
}

/**
 * Extraction locale façon « mode lecture » (Readability). `doc` vient de DOMParser dans l'app,
 * de jsdom en test ; il est modifié sur place.
 */
export function extractArticle(doc: Document): Extracted | null {
  const meta = (sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content ?? null;
  const published = meta('meta[property="article:published_time"]') ?? meta('meta[name="date"]')
    ?? openaiHeroDate(doc) ?? ownTime(doc);
  const codes = unwrapCode(doc);
  const article = new Readability(doc).parse();
  if (!article?.content) return null;
  // Un saut de ligne après chaque bloc, sinon textContent colle les paragraphes. `doc` est inerte (DOMParser).
  const box = doc.createElement("div");
  box.innerHTML = article.content;
  flattenRows(box);
  box.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, tr, br, div").forEach((el) => el.append("\n"));
  const text = cleanText(box.textContent ?? "").replaceAll(INDENT, " ");
  if (text.length < MIN_TEXT_CHARS) return null;
  return {
    title: cleanText(article.title ?? "") || "Sans titre",
    author: article.byline ? cleanText(article.byline) : null,
    publishedAt: isoOrNull(article.publishedTime ?? published),
    text, codes,
  };
}
