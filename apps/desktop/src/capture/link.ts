import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";

/** Favori du navigateur : envoie la page ouverte à BBL. */
export const BOOKMARKLET = "javascript:void(location.href='bbl://ajouter?url='+encodeURIComponent(location.href))";

/**
 * Adresse portée par un lien `bbl://ajouter?url=…`, ou null.
 * N'importe quelle page peut ouvrir un tel lien : seule une adresse web est retenue, et elle ne fait que préremplir.
 */
export function parseCaptureLink(link: string): string | null {
  if (!URL.canParse(link)) return null;
  const parsed = new URL(link);
  // Selon le moteur, « ajouter » est lu comme hôte ou comme chemin.
  if (parsed.protocol !== "bbl:" || (parsed.hostname || parsed.pathname).replace(/\//g, "") !== "ajouter") return null;
  const target = parsed.searchParams.get("url")?.trim() ?? "";
  if (target.length > 4000 || !/^https?:\/\//i.test(target) || !URL.canParse(target)) return null;
  // `href` retire retours à la ligne et espaces : rien ne peut s'ajouter à l'adresse.
  return new URL(target).href;
}

/** Liens reçus par l'app : celui du lancement, puis ceux qui arrivent ensuite. */
export type LinkSource = (onLink: (link: string) => void) => Promise<() => void>;

export const tauriLinks: LinkSource = async (onLink) => {
  const off = await onOpenUrl((links) => links.forEach(onLink));
  (await getCurrent())?.forEach(onLink);
  return off;
};
