import { KnowledgeItem, type Source } from "@bbl/contracts";
import { publisherFor } from "./catalog";
import { cleanText, extractArticle, MIN_TEXT_CHARS, type Extracted } from "./extract";
import { importGithub, importTweet, isPastable, MIN_POST_CHARS, youtubeMeta, YOUTUBE_HELP } from "./platforms";
import type { ImportRepo } from "./repo";
import { hamming, NEAR_DUPLICATE_BITS, simhash } from "./simhash";
import { canonicalUrl, detectFormat, domainOf, type UrlFormat } from "./url";

export type ImportInput =
  | { kind: "url"; url: string }
  /** `url` : lien d'une vidéo YouTube ou d'un post X dont le texte est collé. */
  | { kind: "text"; text: string; title?: string; url?: string }
  | { kind: "pdf"; fileName: string; data: Uint8Array };

export type ImportResult =
  | { status: "imported"; item: KnowledgeItem }
  | { status: "duplicate"; item: KnowledgeItem; duplicateOf: string }
  | { status: "already_imported"; item: KnowledgeItem }
  | { status: "unsupported"; format: UrlFormat; message: string }
  | { status: "error"; message: string };

export interface ImportDeps {
  repo: ImportRepo;
  /** Commande Tauri http_fetch (le réseau passe par le cœur Rust). */
  fetch(url: string): Promise<{ status: number; body: string; finalUrl: string }>;
  /** DOMParser dans l'app, jsdom en test. */
  parseHtml(html: string, url: string): Document;
  /** Extracteur PDF local (voir pdfExtractor). */
  extractPdf(data: Uint8Array, fileName: string): Promise<Extracted | null>;
  now(): string;
  newId(): string;
}

/**
 * Importe un contenu demandé par l'utilisateur : extraction locale, dédoublonnage (URL canonique puis SimHash),
 * enregistrement en statut « pending » pour l'Extracteur (PR10). Ne consomme aucun quota LLM.
 */
export async function importSource(input: ImportInput, deps: ImportDeps): Promise<ImportResult> {
  let url: string | null = null;
  let extracted: Extracted | null;
  if (input.kind === "url") {
    try {
      url = canonicalUrl(input.url);
    } catch {
      return { status: "error", message: "Ce lien n'est pas une adresse web valide." };
    }
    const existing = await deps.repo.findItemByUrl(url);
    if (existing) return { status: "already_imported", item: existing };
    const format = detectFormat(url);
    if (format === "youtube") return { status: "unsupported", format, message: YOUTUBE_HELP };
    if (format === "pdf") {
      return { status: "unsupported", format, message: "Télécharge le PDF puis glisse-le sur la fenêtre pour l'importer." };
    }
    const found = format === "article" ? await fetchArticle(url, deps)
      : format === "x" ? await importTweet(url, deps) : await importGithub(url, deps);
    if ("unsupported" in found) return { status: "unsupported", format, message: found.unsupported };
    if ("error" in found) return { status: "error", message: found.error };
    const finalUrl = canonicalUrl(found.url);
    if (finalUrl !== url) {
      const redirected = await deps.repo.findItemByUrl(finalUrl);
      if (redirected) return { status: "already_imported", item: redirected };
      url = finalUrl;
    }
    if (!found.extracted) return { status: "error", message: "Aucun texte d'article trouvé sur cette page. Colle le texte à la place." };
    extracted = found.extracted;
  } else if (input.kind === "pdf") {
    try {
      extracted = await deps.extractPdf(input.data, input.fileName);
    } catch {
      return { status: "error", message: "Ce fichier n'est pas un PDF lisible." };
    }
    if (!extracted) return { status: "error", message: "Ce PDF ne contient pas de texte (document scanné ?). Colle le texte à la place." };
  } else {
    let format: UrlFormat | null = null;
    if (input.url) {
      try {
        url = canonicalUrl(input.url);
        format = detectFormat(url);
      } catch {
        return { status: "error", message: "Ce lien n'est pas une adresse web valide." };
      }
      // Jamais pour une autre adresse : un texte collé ne doit pas hériter de la confiance d'un éditeur.
      // Et seulement une vidéo ou un post : une chaîne ou un profil regrouperait des textes différents.
      if (!isPastable(url)) return { status: "error", message: "Colle le lien d'une vidéo ou d'un post précis, ou le texte seul." };
      const existing = await deps.repo.findItemByUrl(url);
      if (existing) return { status: "already_imported", item: existing };
    }
    const text = cleanText(input.text);
    const min = format === "x" ? MIN_POST_CHARS : MIN_TEXT_CHARS;
    if (text.length < min) return { status: "error", message: `Texte trop court (${min} caractères au moins).` };
    const meta = format === "youtube" ? await youtubeMeta(url!, deps) : null;
    const title = input.title?.trim() || meta?.title || text.split("\n")[0]!.slice(0, 80);
    extracted = { title, author: meta?.author ?? null, publishedAt: null, text };
  }

  const hash = simhash(extracted.text);
  // SimHash peu fiable sur un texte court : un post avec un lien n'est dédoublonné que par son adresse.
  const near = url && extracted.text.length < MIN_TEXT_CHARS ? undefined
    : (await deps.repo.listSimhashes()).find((s) => hamming(s.simhash, hash) <= NEAR_DUPLICATE_BITS);
  const source = await manualSource(url ? domainOf(url) : null, url, deps);
  const item = KnowledgeItem.parse({
    id: deps.newId(), sourceId: source.id, canonicalUrl: url, title: extracted.title, author: extracted.author,
    publishedAt: extracted.publishedAt, importedAt: deps.now(), text: extracted.text, summary: null, typology: null,
    simhash: hash, score: null, relevanceReason: null, status: near ? "duplicate" : "pending",
  });
  await deps.repo.insertItem(item);
  return near ? { status: "duplicate", item, duplicateOf: near.id } : { status: "imported", item };
}

/** `extracted` nul : page sans article ; la redirection reste à vérifier avant de le dire. */
async function fetchArticle(url: string, deps: ImportDeps): Promise<{ url: string; extracted: Extracted | null } | { error: string }> {
  let res;
  try {
    res = await deps.fetch(url);
  } catch (e) {
    return { error: `Page injoignable : ${e instanceof Error ? e.message : String(e)}` };
  }
  if (res.status < 200 || res.status >= 300) return { error: `La page a répondu ${res.status}.` };
  const finalUrl = canonicalUrl(res.finalUrl || url);
  return { url: finalUrl, extracted: extractArticle(deps.parseHtml(res.body, finalUrl)) };
}

/**
 * Source manuelle par domaine et par éditeur (deux organisations de github.com restent séparées) :
 * niveau A si le catalogue reconnaît l'adresse, sinon C.
 */
async function manualSource(domain: string | null, url: string | null, deps: ImportDeps): Promise<Source> {
  const product = (url && publisherFor(url)?.name) || null;
  const found = await deps.repo.findManualSource(domain, product);
  if (found) return found;
  const source: Source = {
    id: deps.newId(), kind: "manual", url: url ? new URL(url).origin : null, domain, product, trustLevel: product ? "A" : "C", userTrusted: false,
  };
  await deps.repo.insertSource(source);
  return source;
}
