import { canonicalUrl, detectFormat } from "./url";

/** Veille à la demande : lit des flux publiés, sans rien importer ni appeler Claude. */
export interface WatchSource {
  id: string;
  label: string;
  /** « releases » : versions d'un dépôt par l'API GitHub ; « feed » : flux RSS ou Atom. */
  kind: "feed" | "releases";
  url: string;
}

const releases = (label: string, repo: string): WatchSource =>
  ({ id: repo, label, kind: "releases", url: `https://api.github.com/repos/${repo}/releases?per_page=20` });

export const WATCH_SOURCES: readonly WatchSource[] = [
  releases("Claude Code : versions", "anthropics/claude-code"),
  releases("Codex (OpenAI) : versions", "openai/codex"),
  releases("Gemini CLI (Google) : versions", "google-gemini/gemini-cli"),
  releases("MCP (spécification) : versions", "modelcontextprotocol/modelcontextprotocol"),
  { id: "openai-news", label: "OpenAI : actualités", kind: "feed", url: "https://openai.com/news/rss.xml" },
  { id: "deepmind-blog", label: "Google DeepMind : blog", kind: "feed", url: "https://deepmind.google/blog/rss.xml" },
  { id: "google-ai-blog", label: "Google : blog IA", kind: "feed", url: "https://blog.google/innovation-and-ai/technology/ai/rss/" },
  { id: "mcp-blog", label: "Blog MCP", kind: "feed", url: "https://blog.modelcontextprotocol.io/index.xml" },
  { id: "simon-willison", label: "Simon Willison", kind: "feed", url: "https://simonwillison.net/atom/everything/" },
  { id: "armin-ronacher", label: "Armin Ronacher", kind: "feed", url: "https://lucumr.pocoo.org/feed.atom" },
  { id: "hamel-husain", label: "Hamel Husain", kind: "feed", url: "https://hamel.dev/index.xml" },
  { id: "eugene-yan", label: "Eugene Yan", kind: "feed", url: "https://eugeneyan.com/rss/" },
  { id: "lilian-weng", label: "Lilian Weng", kind: "feed", url: "https://lilianweng.github.io/index.xml" },
];

/**
 * Source ajoutée par la personne : le lien d'un dépôt GitHub suit ses versions, toute autre adresse est lue comme un flux.
 * Le nom n'est qu'un libellé : la confiance d'un import vient de son adresse, jamais de cette liste.
 */
export function followedSource(address: string, name?: string): WatchSource {
  const u = new URL(address);
  const repo = /^(?:www\.)?github\.com$/i.test(u.hostname) && detectFormat(canonicalUrl(address)) === "github"
    // Toute page du dépôt le désigne, sauf ses flux Atom, lus comme des flux.
    && !u.pathname.endsWith(".atom") ? /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/|$)/.exec(u.pathname) : null;
  if (!repo) return { id: address, label: name || u.hostname, kind: "feed", url: address };
  const id = `${repo[1]}/${repo[2]}`;
  return { ...releases(name || `${id} : versions`, id), id };
}

export interface WatchItem {
  url: string;
  title: string;
  publishedAt: string;
  source: string;
}

export interface WatchResult {
  /** Une fois triées : la raison, et la même annonce chez d'autres sources. */
  items: (WatchItem & { reasons?: string[]; also?: WatchItem[] })[];
  /** Sources illisibles, avec la raison : les autres sont tout de même listées. */
  errors: { source: string; message: string }[];
}

export interface WatchDeps {
  fetch(url: string): Promise<{ status: number; body: string; finalUrl: string }>;
  /** DOMParser en mode XML. */
  parseXml(xml: string): Document;
  /** Vrai si cette adresse canonique est déjà importée. */
  known(url: string): Promise<boolean>;
  now(): string;
}

export const WATCH_DAYS = 30;
export const WATCH_PER_SOURCE = 8;

interface Entry {
  link: string;
  title: string;
  date: string;
}

function feedEntries(doc: Document): Entry[] {
  const nodes = [...Array.from(doc.getElementsByTagName("item")), ...Array.from(doc.getElementsByTagName("entry"))];
  if (nodes.length === 0 && !/^(rss|feed|RDF)$/.test(doc.documentElement?.localName ?? "")) {
    throw new Error("Ce n'est pas un flux RSS ou Atom.");
  }
  return nodes.map((node) => {
    const children = Array.from(node.children);
    const text = (...names: string[]) => {
      for (const name of names) {
        const value = children.find((c) => c.localName === name)?.textContent?.trim();
        if (value) return value;
      }
      return "";
    };
    // Atom : l'adresse est dans href, sur le lien « alternate » ; RSS : dans le texte de la balise.
    const atom = children.find((c) => c.localName === "link" && c.hasAttribute("href") && (c.getAttribute("rel") ?? "alternate") === "alternate");
    return { link: atom?.getAttribute("href") ?? text("link"), title: text("title"), date: text("published", "pubDate", "date", "updated") };
  });
}

function releaseEntries(body: string): Entry[] {
  const data: unknown = JSON.parse(body);
  if (!Array.isArray(data)) throw new Error("Réponse inattendue de GitHub.");
  return (data as Record<string, unknown>[])
    .filter((r) => !r.draft && !r.prerelease)
    .map((r) => ({ link: String(r.html_url ?? ""), title: String(r.name || r.tag_name || ""), date: String(r.published_at ?? "") }));
}

async function readSource(source: WatchSource, deps: WatchDeps): Promise<WatchItem[]> {
  const res = await deps.fetch(source.url);
  if (source.kind === "releases" && (res.status === 403 || res.status === 429)) {
    throw new Error("GitHub limite les lectures sans compte (60 par heure) : réessaie plus tard.");
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`La source a répondu ${res.status}.`);
  const entries = source.kind === "releases" ? releaseEntries(res.body) : feedEntries(deps.parseXml(res.body));
  const now = Date.parse(deps.now());
  const recent: WatchItem[] = [];
  for (const e of entries) {
    const time = Date.parse(e.date);
    if (!e.link || Number.isNaN(time) || now - time > WATCH_DAYS * 86_400_000) continue;
    let url: string;
    try {
      url = canonicalUrl(new URL(e.link, res.finalUrl || source.url).toString());
    } catch {
      continue;
    }
    // Une vidéo ou un PDF ne s'importe pas d'un clic.
    const format = detectFormat(url);
    if (format === "youtube" || format === "pdf") continue;
    const title = source.kind === "releases" ? `${source.id} ${e.title}` : e.title;
    recent.push({ url, title: title || url, publishedAt: new Date(time).toISOString(), source: source.label });
  }
  recent.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const fresh: WatchItem[] = [];
  // Un flux peut répéter une adresse : elle ne doit pas prendre deux places.
  for (const item of new Map(recent.map((i) => [i.url, i])).values()) {
    if (fresh.length === WATCH_PER_SOURCE) break;
    if (!(await deps.known(item.url))) fresh.push(item);
  }
  return fresh;
}

/** Nouveautés des sources choisies, de la plus récente à la plus ancienne, sans doublon d'adresse. */
export async function runWatch(sources: readonly WatchSource[], deps: WatchDeps): Promise<WatchResult> {
  const errors: WatchResult["errors"] = [];
  const lists = await Promise.all(sources.map((source) => readSource(source, deps).catch((e: unknown) => {
    errors.push({ source: source.label, message: e instanceof Error ? e.message : String(e) });
    return [] as WatchItem[];
  })));
  const byUrl = new Map(lists.flat().map((item) => [item.url, item]));
  return { items: [...byUrl.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)), errors };
}
