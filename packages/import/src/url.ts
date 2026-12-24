/** Paramètres de suivi retirés de l'URL canonique. */
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|s|si)$/i;

/** URL canonique : https, hôte en minuscules sans « www. », sans fragment ni paramètres de suivi, sans « / » final. */
export function canonicalUrl(raw: string): string {
  const u = new URL(raw.trim());
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`Protocole non pris en charge : ${u.protocol}`);
  u.protocol = "https:";
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
  u.hash = "";
  u.port = "";
  normalizePlatform(u);
  for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
  u.searchParams.sort();
  let out = u.toString();
  if (u.pathname !== "/" && out.endsWith("/")) out = out.slice(0, -1);
  return out.replace(/\/\?/, "?").replace(/^(https:\/\/[^/?]+)\/$/, "$1");
}

const isThreadReader = (u: URL) => u.hostname.replace(/^www\./, "") === "threadreaderapp.com";

/** Vrai pour un lien Thread Reader : BBL n'en lit jamais la page, leurs conditions ne le permettent pas. */
export function isThreadReaderLink(raw: string): boolean {
  return URL.canParse(raw.trim()) && isThreadReader(new URL(raw.trim()));
}

/** Une seule adresse par vidéo et par post, quelle que soit la forme du lien. */
function normalizePlatform(u: URL): void {
  const host = u.hostname.replace(/^(m|mobile)\./, "");
  if (host === "youtube.com" || host === "youtu.be") {
    const id = host === "youtu.be" ? u.pathname.split("/")[1]
      : u.pathname === "/watch" ? u.searchParams.get("v") : /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1];
    if (!id) return;
    u.hostname = "youtube.com";
    u.pathname = "/watch";
    u.search = new URLSearchParams({ v: id }).toString();
  } else if (isThreadReader(u)) {
    // Le numéro est celui d'un post X ; le compte n'est pas dans le lien, « i » en tient lieu.
    const id = /^\/thread\/(\d+)(?:\.html)?\/?$/.exec(u.pathname)?.[1];
    if (!id) return;
    u.hostname = "x.com";
    u.pathname = `/i/status/${id}`;
    u.search = "";
  } else if (host === "x.com" || host === "twitter.com") {
    const post = /^\/([^/]+)\/status\/(\d+)/.exec(u.pathname);
    if (!post) return;
    u.hostname = "x.com";
    u.pathname = `/${post[1]}/status/${post[2]}`;
    u.search = "";
  }
}

export type UrlFormat = "article" | "youtube" | "x" | "github" | "pdf";

/** Devine le format d'une URL (les PDF se glissent sur la fenêtre ; voir platforms.ts pour le reste). */
export function detectFormat(url: string): UrlFormat {
  const u = new URL(url);
  const host = u.hostname.replace(/^(www|m|mobile)\./, "");
  if (host === "youtube.com" || host === "youtu.be") return "youtube";
  if (host === "x.com" || host === "twitter.com") return "x";
  const segments = u.pathname.split("/").filter(Boolean);
  // Les pages du site GitHub lui-même restent des articles.
  const site = ["about", "blog", "features", "topics", "collections", "orgs", "sponsors", "marketplace", "resources", "solutions"];
  if (host === "github.com" && segments.length >= 2 && !site.includes(segments[0]!)) return "github";
  if (u.pathname.toLowerCase().endsWith(".pdf")) return "pdf";
  return "article";
}

export function domainOf(url: string): string {
  return new URL(url).hostname.replace(/^www\./, "");
}
