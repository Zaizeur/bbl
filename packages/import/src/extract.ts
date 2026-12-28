import { Readability } from "@mozilla/readability";

export interface Extracted {
  title: string;
  author: string | null;
  publishedAt: string | null;
  text: string;
  /** Le même texte sans ses blocs de code : ce que donnaient les lectures faites avant qu'on sache les garder. */
  prose?: string;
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

/** Vrai si seuls les espaces ou les séparateurs de cases diffèrent : la page n'a pas changé, sa mise en texte si. */
export function sameWords(a: string, b: string): boolean {
  const bare = (s: string) => s.replace(/[\s|]+/g, "");
  return bare(a) === bare(b);
}

/** Onglet non choisi d'un exemple (le même code dans un autre langage), ou bloc réservé à un autre affichage. */
function isHidden(el: Element): boolean {
  const classes = el.classList;
  return el.hasAttribute("hidden") || /display:\s*none/i.test(el.getAttribute("style") ?? "")
    || (classes.contains("hidden") && !Array.from(classes).some((c) => /:(block|flex|grid|contents|inline)/.test(c)));
}

/** Texte d'un bloc de code, une ligne par ligne, même quand la page numérote les lignes ou les range dans des balises. */
function codeText(pre: Element): string {
  pre.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  const raw = pre.textContent ?? "";
  let box = pre;
  while (box.children.length === 1 && box.textContent === box.children[0]!.textContent) box = box.children[0]!;
  const inner = Array.from(box.children);
  if (raw.trim().includes("\n") || inner.length < 2) return raw;
  // Des morceaux colorés d'une même ligne ne sont pas des lignes : seuls des blocs ou une numérotation complète en font.
  const lines = inner.map((c) => c.textContent ?? "");
  const numbered = lines.every((l, i) => l.trimStart().startsWith(String(i + 1)));
  if (numbered) return lines.map((l, i) => l.trimStart().slice(String(i + 1).length)).join("\n");
  return inner.every((c) => /^(div|p|li)$/i.test(c.tagName) || c.classList.contains("line")) ? lines.join("\n") : raw;
}

/** Tient la place d'une espace de retrait pendant `cleanText` : un caractère qu'aucun texte ne contient. */
const INDENT = "\uFDD0";
/** Début et fin d'un bloc de code, le temps de l'extraction. */
const CODE = ["\uFDD1", "\uFDD2"] as const;

/** Garde le retrait des lignes (en Python, il porte le sens), moins celui que toutes partagent. */
function markIndent(code: string): string {
  const lines = code.replace(/\r/g, "").replace(/\t/g, "    ").replace(/\u00a0/g, " ").split("\n");
  const depth = (l: string) => l.length - l.trimStart().length;
  const shared = Math.min(...lines.filter((l) => l.trim()).map(depth));
  return lines.map((l) => (l.trim() ? INDENT.repeat(depth(l) - shared) + l.trimStart() : "")).join("\n");
}

/** Contenu qui n'est pas l'habillage d'un bloc de code. */
const PROSE = "p, ul, ol, table, blockquote, img, h1, h2, h3, h4, h5, h6";
/** Nom du langage ou du fichier, titre court : au-delà, le bloc contient autre chose que son code. */
const MAX_FRAME_CHARS = 80;

/** Une étiquette (langage, nom de fichier) ne dépasse pas trois mots ; au-delà, c'est une phrase de l'article. */
const MAX_LABEL_WORDS = 3;

/** Phrases du cadre, avant puis après le code : ni bouton, ni étiquette. */
function framedText(box: Element, pre: Element): [string[], string[]] {
  const around: [string[], string[]] = [[], []];
  const visit = (el: Element) => {
    if (el === pre || /^(button|style|script|svg)$/i.test(el.tagName) || el.getAttribute("role") === "button") return;
    if (el.contains(pre)) {
      el.childNodes.forEach((n) => (n.nodeType === 1 ? visit(n as Element) : keep(n)));
    } else keep(el);
  };
  const keep = (n: Node) => {
    const copy = n.cloneNode(true) as Element;
    if (n.nodeType === 1) copy.querySelectorAll("button, style, script, svg, [role=button]").forEach((b) => b.remove());
    const text = (copy.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.split(" ").length <= MAX_LABEL_WORDS) return;
    around[n.compareDocumentPosition(pre) & 4 /* DOCUMENT_POSITION_FOLLOWING */ ? 0 : 1].push(text);
  };
  visit(box);
  return around;
}

/**
 * Sort chaque bloc de code de son habillage (cadre défilant, bouton, onglets) : Readability prend ces cadres pour
 * des éléments de page et les retire avec leur code.
 */
function unwrapCode(doc: Document): void {
  const pres = () => Array.from(doc.querySelectorAll("pre"));
  const visibleIn = (root: Element, pre: Element) => {
    for (let el: Element | null = pre; el && el !== root; el = el.parentElement) if (isHidden(el)) return false;
    return true;
  };
  const shown = new Map<Element, boolean>();
  const showsCode = (group: Element) => {
    if (!shown.has(group)) shown.set(group, Array.from(group.querySelectorAll("pre")).some((p) => visibleIn(group, p)));
    return shown.get(group)!;
  };
  /** Caché, alors qu'un autre bloc du même groupe est affiché : le même exemple dans un autre langage. */
  const isOtherTab = (pre: Element) => {
    for (let el: Element | null = pre; el?.parentElement && el !== doc.body; el = el.parentElement) {
      if (isHidden(el) && showsCode(el.parentElement)) return true;
    }
    return false;
  };
  // D'abord les onglets cachés : ils empêcheraient de reconnaître le cadre du bloc affiché.
  pres().filter(isOtherTab).forEach((pre) => pre.remove());
  for (const pre of pres()) {
    // Un tableau qui met en page du code numéroté garde sa forme, comme un bloc dans un bloc.
    if (!pre.isConnected || pre.closest("table") || pre.parentElement?.closest("pre")) continue;
    const text = codeText(pre);
    if (!text.trim()) continue;
    const chars = (el: Element) => (el.textContent ?? "").replace(/\s+/g, "").length;
    const size = (el: Element) => Array.from(el.querySelectorAll("button")).reduce((n, b) => n - chars(b), chars(el));
    const own = size(pre);
    let box: Element = pre;
    for (let up = pre.parentElement; up && !/^(body|main|article|section|li|td|dd|details)$/i.test(up.tagName); up = up.parentElement) {
      if (up.querySelectorAll("pre").length > 1 || up.querySelector(PROSE) || size(up) - own > MAX_FRAME_CHARS) break;
      box = up;
    }
    const make = (tag: string, content: string) => Object.assign(doc.createElement(tag), { textContent: content });
    const [before, after] = framedText(box, pre);
    box.replaceWith(...before.map((t) => make("p", t)), make("pre", `${CODE[0]}${markIndent(text)}${CODE[1]}`), ...after.map((t) => make("p", t)));
  }
}

/**
 * Extraction locale façon « mode lecture » (Readability). `doc` vient de DOMParser dans l'app,
 * de jsdom en test ; il est modifié sur place.
 */
export function extractArticle(doc: Document): Extracted | null {
  const meta = (sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content ?? null;
  const published = meta('meta[property="article:published_time"]') ?? meta('meta[name="date"]')
    ?? openaiHeroDate(doc) ?? ownTime(doc);
  unwrapCode(doc);
  const article = new Readability(doc).parse();
  if (!article?.content) return null;
  // Un saut de ligne après chaque bloc, sinon textContent colle les paragraphes. `doc` est inerte (DOMParser).
  const box = doc.createElement("div");
  box.innerHTML = article.content;
  flattenRows(box);
  box.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, tr, br, div").forEach((el) => el.append("\n"));
  const marked = box.textContent ?? "";
  const text = cleanText(marked.replace(/[\uFDD1\uFDD2]/g, "")).replaceAll(INDENT, " ");
  if (text.length < MIN_TEXT_CHARS) return null;
  return {
    title: cleanText(article.title ?? "") || "Sans titre",
    author: article.byline ? cleanText(article.byline) : null,
    publishedAt: isoOrNull(article.publishedTime ?? published),
    text, prose: cleanText(marked.replace(/\uFDD1[^\uFDD2]*\uFDD2/g, "")),
  };
}
