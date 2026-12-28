import { cleanText, type Extracted } from "./extract";

/** YouTube, X et GitHub : uniquement par les interfaces publiées (API REST, oEmbed), jamais par lecture des pages. */

export interface PlatformDeps {
  fetch(url: string): Promise<{ status: number; body: string; finalUrl: string }>;
  parseHtml(html: string, url: string): Document;
}

export type PlatformResult =
  /** `account` : compte X de l'auteur, tel que X le donne (jamais lu dans le lien saisi). */
  | { extracted: Extracted; url: string; account?: string; fork?: boolean }
  | { unsupported: string }
  | { error: string };

export const YOUTUBE_HELP =
  "BBL ne télécharge pas les transcriptions YouTube (les conditions du site l'interdisent). Sur YouTube, ouvre « Afficher la transcription », "
  + "puis colle ici le lien sur la première ligne et la transcription en dessous.";
export const X_HELP = "Colle le lien sur la première ligne et le texte du post en dessous.";
const GITHUB_HELP = "Seuls la page d'un dépôt et les notes d'une version s'importent. Sinon, colle le texte.";

/** Un post est court : le seuil des articles le refuserait. */
export const MIN_POST_CHARS = 20;

const unreachable = (e: unknown) => ({ error: `Page injoignable : ${e instanceof Error ? e.message : String(e)}` });

async function getJson(url: string, deps: PlatformDeps): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const res = await deps.fetch(url);
  if (res.status < 200 || res.status >= 300) return { status: res.status, data: null };
  try {
    const data: unknown = JSON.parse(res.body);
    return { status: res.status, data: data && typeof data === "object" ? data as Record<string, unknown> : null };
  } catch {
    return { status: res.status, data: null };
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const iso = (v: unknown): string | null => {
  const s = str(v);
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
};

/** Adresse canonique d'une vidéo ou d'un post : les seules auxquelles un texte collé peut être rattaché. */
export function isPastable(url: string): boolean {
  const u = new URL(url);
  if (u.hostname === "youtube.com") return u.pathname === "/watch" && u.searchParams.has("v");
  return u.hostname === "x.com" && /^\/\w+\/status\/\d+$/.test(u.pathname);
}

/** Titre et auteur d'une vidéo (oEmbed) ; null si indisponible, le collage reste possible sans. */
export async function youtubeMeta(url: string, deps: PlatformDeps): Promise<{ title: string | null; author: string | null }> {
  try {
    const { data } = await getJson(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, deps);
    return { title: str(data?.title), author: str(data?.author_name) };
  } catch {
    return { title: null, author: null };
  }
}

export async function importTweet(url: string, deps: PlatformDeps): Promise<PlatformResult> {
  if (!/^\/[A-Za-z0-9_]+\/status\/\d+$/.test(new URL(url).pathname)) return { unsupported: `Ce lien n'est pas un post. ${X_HELP}` };
  let res;
  try {
    res = await getJson(`https://publish.x.com/oembed?omit_script=true&dnt=true&lang=en&url=${encodeURIComponent(url)}`, deps);
  } catch (e) {
    return unreachable(e);
  }
  const html = str(res.data?.html);
  if (!html) return { error: `X ne donne pas ce post (réponse ${res.status} : supprimé, protégé ou limité). ${X_HELP}` };
  const doc = deps.parseHtml(html, url);
  const p = doc.querySelector("blockquote p");
  p?.querySelectorAll("br").forEach((br) => br.append("\n"));
  const text = cleanText(p?.textContent ?? "");
  if (/(…|\.\.\.)(\s*https:\/\/t\.co\/\w+)?$/.test(text)) return { error: `X ne donne que le début de ce post. ${X_HELP}` };
  if (text.replace(/https?:\/\/\S+|pic\.twitter\.com\/\S+/g, "").trim().length < MIN_POST_CHARS) {
    return { error: `Ce post ne contient presque pas de texte. ${X_HELP}` };
  }
  const author = str(res.data?.author_name);
  const links = doc.querySelectorAll("blockquote > a");
  const date = links[links.length - 1]?.textContent?.trim();
  const title = `${author ?? "Post X"} : ${text.split("\n")[0]!}`.slice(0, 100);
  const account = /^https:\/\/(?:x|twitter)\.com\/(\w+)\/?$/.exec(str(res.data?.author_url) ?? "")?.[1];
  return { url, account, extracted: { title, author, publishedAt: date ? iso(`${date} UTC`) : null, text } };
}

/** Markdown sans ce qui n'est pas du texte : commentaires, images et badges, balises HTML. */
function readableMarkdown(md: string): string {
  return cleanText(md
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)|!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<\/t[dh]>(?=\s*<t[dh]\b)/gi, " | ")
    .replace(/<\/?(a|p|div|img|br|h[1-6]|picture|source|sub|sup|details|summary|table|tr|td|th|tbody|thead|b|i|em|strong|span|center|kbd)\b[^>]*>/gi, ""));
}

function fromBase64(content: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(content.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
}

function githubError(status: number): PlatformResult {
  if (status === 404) return { error: "Dépôt ou version introuvable sur GitHub (ou privé)." };
  if (status === 403 || status === 429) return { error: "GitHub limite les lectures sans compte (60 par heure) : réessaie plus tard." };
  return { error: `GitHub a répondu ${status}.` };
}

export async function importGithub(url: string, deps: PlatformDeps): Promise<PlatformResult> {
  const [owner = "", repo = "", ...rest] = new URL(url).pathname.split("/").filter(Boolean);
  const name = repo.replace(/\.git$/, "");
  const release = rest[0] === "releases" && rest[1] === "tag" && rest.length > 2 ? rest.slice(2).join("/") : null;
  if (![owner, name].every((s) => /^[\w.-]+$/.test(s) && !/^\.+$/.test(s)) || (rest.length > 0 && !release)) {
    return { unsupported: GITHUB_HELP };
  }
  const api = `https://api.github.com/repos/${owner}/${name}`;
  try {
    if (release) {
      const { status, data } = await getJson(`${api}/releases/tags/${encodeURIComponent(decodeURIComponent(release))}`, deps);
      const htmlUrl = str(data?.html_url);
      if (!data || !htmlUrl) return githubError(status);
      const title = `${owner}/${name} ${str(data.name) ?? str(data.tag_name) ?? ""}`.trim();
      const text = readableMarkdown(str(data.body) ?? "");
      if (text.length < MIN_POST_CHARS) return { error: "Cette version n'a pas de notes." };
      const author = str((data.author as { login?: unknown } | undefined)?.login);
      return { url: htmlUrl, extracted: { title, author, publishedAt: iso(data.published_at), text } };
    }

    const info = await getJson(api, deps);
    const htmlUrl = str(info.data?.html_url);
    if (!info.data || !htmlUrl) return githubError(info.status);
    const readme = await getJson(`${api}/readme`, deps);
    if (!readme.data && readme.status !== 404) return githubError(readme.status);
    const content = str(readme.data?.content);
    const description = str(info.data.description);
    const text = cleanText([description, content ? readableMarkdown(fromBase64(content)) : null].filter(Boolean).join("\n\n"));
    if (text.length < MIN_POST_CHARS) return { error: "Ce dépôt n'a ni README ni description." };
    // La date utile est celle du dernier changement du README ; sans elle, le contenu reste sans date.
    let publishedAt: string | null = null;
    const path = str(readme.data?.path);
    if (path) {
      // Facultatif : un échec ici ne doit pas perdre le README déjà lu.
      try {
        const commits = await deps.fetch(`${api}/commits?per_page=1&path=${encodeURIComponent(path)}`);
        if (commits.status === 200) {
          const [last] = JSON.parse(commits.body) as { commit?: { committer?: { date?: unknown } } }[];
          publishedAt = iso(last?.commit?.committer?.date);
        }
      } catch {
        publishedAt = null;
      }
    }
    const title = str(info.data.full_name) ?? `${owner}/${name}`;
    const author = str((info.data.owner as { login?: unknown } | undefined)?.login);
    return { url: htmlUrl, fork: info.data.fork === true, extracted: { title, author, publishedAt, text } };
  } catch (e) {
    return unreachable(e);
  }
}
