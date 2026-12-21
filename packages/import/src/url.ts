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
  for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
  u.searchParams.sort();
  let out = u.toString();
  if (u.pathname !== "/" && out.endsWith("/")) out = out.slice(0, -1);
  return out.replace(/\/\?/, "?").replace(/^(https:\/\/[^/?]+)\/$/, "$1");
}

export type UrlFormat = "article" | "youtube" | "x" | "github" | "pdf";

/** Devine le format d'une URL (seul « article » est importé en PR9 ; le reste arrive en PR9b et PR21). */
export function detectFormat(url: string): UrlFormat {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\.|^m\./, "");
  if (host === "youtube.com" || host === "youtu.be") return "youtube";
  if (host === "x.com" || host === "twitter.com") return "x";
  if (host === "github.com" && u.pathname.split("/").filter(Boolean).length >= 2) return "github";
  if (u.pathname.toLowerCase().endsWith(".pdf")) return "pdf";
  return "article";
}

export function domainOf(url: string): string {
  return new URL(url).hostname.replace(/^www\./, "");
}
