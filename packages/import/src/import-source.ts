import { KnowledgeItem, type Source } from "@bbl/contracts";
import { publisherFor } from "./catalog";
import { normalizeForQuote } from "./extractor/quotes";
import { personFor, personForHandle, type Person } from "./people";
import { sourceIdentity, trustKey } from "./trust-choices";
import { cleanText, extractArticle, MIN_TEXT_CHARS, sameWords, type Extracted } from "./extract";
import { importGithub, importTweet, isPastable, MIN_POST_CHARS, youtubeMeta, YOUTUBE_HELP } from "./platforms";
import { UNKEYED_SOURCE, type ImportRepo } from "./repo";
import { PdfTooLong } from "./pdf";
import { hamming, NEAR_DUPLICATE_BITS, simhash } from "./simhash";
import { canonicalUrl, detectFormat, domainOf, isThreadReaderLink, type UrlFormat } from "./url";

export type ImportInput =
  /** `refresh` : relire une page déjà importée, sur demande. */
  | { kind: "url"; url: string; refresh?: boolean }
  /** `url` : lien d'une vidéo YouTube ou d'un post X dont le texte est collé. */
  | { kind: "text"; text: string; title?: string; url?: string }
  /** Texte transcrit d'une capture d'écran : traité comme un texte collé, jamais officiel ni crédible. */
  | { kind: "image"; text: string; title?: string }
  | { kind: "pdf"; fileName: string; data: Uint8Array };

export type ImportResult =
  | { status: "imported"; item: KnowledgeItem }
  | { status: "duplicate"; item: KnowledgeItem; duplicateOf: string }
  | { status: "already_imported"; item: KnowledgeItem }
  /** Fil X collé : il a remplacé le texte du post déjà importé (`previousText` : ce qui en avait été lu), déjà analysé ou non (`analyzed`). */
  | { status: "replaced"; item: KnowledgeItem; previousText: string; analyzed: boolean }
  /** Page relue : son texte n'a pas changé. */
  | { status: "unchanged"; item: KnowledgeItem }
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

export const PDF_HELP = "Ce lien mène à un PDF. Télécharge-le puis glisse-le sur la fenêtre pour l'importer.";

export const THREAD_READER_HELP =
  "BBL ne lit pas Thread Reader (leurs conditions ne le permettent pas). Sur leur page, copie le texte du fil, "
  + "puis colle ici le lien sur la première ligne et le texte en dessous.";

/**
 * Importe un contenu demandé par l'utilisateur : extraction locale, dédoublonnage (URL canonique puis SimHash),
 * enregistrement en statut « pending » pour l'Extracteur (PR10). Ne consomme aucun quota LLM.
 */
export async function importSource(input: ImportInput, deps: ImportDeps): Promise<ImportResult> {
  let url: string | null = null;
  let extracted: Extracted | null;
  // Seule une page récupérée par l'app peut désigner une personne du catalogue.
  let person: Person | null = null;
  // Clé de confiance d'une page lue par l'app ; null pour un texte collé ou un fork.
  let key: string | null = null;
  if (input.kind === "url") {
    try {
      url = canonicalUrl(input.url);
    } catch {
      return { status: "error", message: "Ce lien n'est pas une adresse web valide." };
    }
    const existing = await deps.repo.findItemByUrl(url);
    if (existing) return input.refresh ? refreshPage(existing, deps) : { status: "already_imported", item: existing };
    const format = detectFormat(url);
    if (isThreadReaderLink(input.url)) return { status: "unsupported", format, message: THREAD_READER_HELP };
    if (format === "youtube") return { status: "unsupported", format, message: YOUTUBE_HELP };
    if (format === "pdf") {
      return { status: "unsupported", format, message: PDF_HELP };
    }
    const found = format === "article" ? await fetchArticle(url, deps)
      : format === "x" ? await importTweet(url, deps) : await importGithub(url, deps);
    if ("unsupported" in found) return { status: "unsupported", format: found.unsupported === PDF_HELP ? "pdf" : format, message: found.unsupported };
    if ("error" in found) return { status: "error", message: found.error };
    const finalUrl = canonicalUrl(found.url);
    if (finalUrl !== url) {
      const redirected = await deps.repo.findItemByUrl(finalUrl);
      if (redirected) return { status: "already_imported", item: redirected };
      url = finalUrl;
    }
    if (!found.extracted) return { status: "error", message: "Aucun texte d'article trouvé sur cette page. Colle le texte à la place." };
    extracted = found.extracted;
    const account = "account" in found && typeof found.account === "string" ? found.account : null;
    // Le README d'un fork est écrit par les auteurs du dépôt d'origine.
    const fork = "fork" in found && found.fork === true;
    person = format === "x" ? (account ? personForHandle(account) : null) : fork ? null : personFor(url);
    // Sur X, le compte est celui que X donne, jamais celui écrit dans le lien.
    key = format === "x" ? (account ? trustKey(`https://x.com/${account}`) : null) : fork ? null : trustKey(url);
  } else if (input.kind === "pdf") {
    try {
      extracted = await deps.extractPdf(input.data, input.fileName);
    } catch (e) {
      if (e instanceof PdfTooLong) return { status: "error", message: e.message };
      return { status: "error", message: "Ce fichier n'est pas un PDF lisible." };
    }
    if (!extracted) return { status: "error", message: "Ce PDF ne contient pas de texte (document scanné ?). Colle le texte à la place." };
  } else if (input.kind === "image") {
    const text = cleanText(input.text);
    if (text.length < MIN_POST_CHARS) return { status: "error", message: "Aucun texte lisible sur cette image." };
    extracted = { title: input.title?.trim() || text.split("\n")[0]!.slice(0, 80), author: null, publishedAt: null, text };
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
      if (existing) {
        return format === "x" ? replaceWithThread(existing, cleanText(input.text), deps) : { status: "already_imported", item: existing };
      }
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
  const near = (url || input.kind === "image") && extracted.text.length < MIN_TEXT_CHARS ? undefined
    : (await deps.repo.listSimhashes()).find((s) => hamming(s.simhash, hash) <= NEAR_DUPLICATE_BITS);
  const source = await manualSource(url ? domainOf(url) : null, url, person, key, deps);
  const item = KnowledgeItem.parse({
    id: deps.newId(), sourceId: source.id, canonicalUrl: url, title: extracted.title, author: extracted.author,
    publishedAt: extracted.publishedAt, importedAt: deps.now(), text: extracted.text, summary: null, typology: null,
    simhash: hash, score: null, relevanceReason: null, status: near ? "duplicate" : "pending",
  });
  await deps.repo.insertItem(item);
  return near ? { status: "duplicate", item, duplicateOf: near.id } : { status: "imported", item };
}

/** Une page lue par l'app : un PDF, un texte collé ou un post ne se relisent pas. */
export const isRefreshable = (url: string): boolean => ["article", "github"].includes(detectFormat(url));

/**
 * Relit une page déjà importée. Même entrée, même source : seul son texte change, ses affirmations restent.
 * Aucun appel à Claude ici : l'analyse ne repart que si le texte a changé.
 */
async function refreshPage(existing: KnowledgeItem, deps: ImportDeps): Promise<ImportResult> {
  const url = existing.canonicalUrl!;
  if (!isRefreshable(url) || existing.status === "duplicate") return { status: "already_imported", item: existing };
  const found = detectFormat(url) === "github" ? await importGithub(url, deps) : await fetchArticle(url, deps);
  if ("unsupported" in found) return { status: "error", message: found.unsupported };
  if ("error" in found) return { status: "error", message: found.error };
  // Une autre adresse peut être un autre auteur : elle ne doit pas hériter de la confiance de celle-ci.
  if (canonicalUrl(found.url) !== url) return { status: "error", message: `La page a déménagé : importe sa nouvelle adresse (${found.url}).` };
  const text = found.extracted?.text;
  // Page de consentement, accès payant, panne : le texte connu vaut mieux qu'un reste de page.
  if (!text || text.length < existing.text.length / 2) {
    return { status: "error", message: "La page lue paraît incomplète : le texte déjà importé est gardé." };
  }
  if (normalizeForQuote(text) === normalizeForQuote(existing.text)) {
    // Mêmes mots, mais le retrait du code n'était pas gardé à l'import : repris sans refaire l'analyse.
    if (text.length > existing.text.length) await deps.repo.reflowItemText(existing, text);
    return { status: "unchanged", item: { ...existing, text } };
  }
  // Les nouveaux passages ne datent pas de la première version : sans date plus récente sur la page, elle devient inconnue (et le reste),
  // sinon une affirmation plus ancienne qu'eux pourrait les rendre obsolètes.
  const date = found.extracted?.publishedAt ?? null;
  // Un dépôt GitHub donne la date du dernier changement de son README : après une lecture manquée, elle peut revenir.
  const since = existing.publishedAt ?? (/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(url) ? existing.importedAt : null);
  const newer = date && since && date > since ? date : null;
  // Même page, tableaux mieux lus qu'à l'import (cases séparées) : sa date reste bonne. De même quand l'import avait perdu
  // tous ses exemples de code, sauf si la page affiche une date plus récente : l'exemple peut être un ajout.
  const same = (t: string | undefined) => t !== undefined && sameWords(t, existing.text);
  const publishedAt = same(text) || same(found.extracted?.unrepeated) ? existing.publishedAt ?? newer
    : newer ?? (same(found.extracted?.prose) ? existing.publishedAt : null);
  const item: KnowledgeItem = { ...existing, publishedAt, text, simhash: simhash(text), status: "pending" };
  const previousText = await deps.repo.readText(existing);
  await deps.repo.replaceItemText(existing, item);
  return { status: "replaced", item, previousText, analyzed: existing.status === "classified" };
}

/**
 * Le fil complet d'un post déjà importé : même entrée, même adresse, source anonyme (un texte collé n'est ni officiel ni crédible).
 * Le post doit y figurer, pour que ses affirmations gardent leur citation et qu'un autre fil ne l'écrase pas.
 */
async function replaceWithThread(existing: KnowledgeItem, text: string, deps: ImportDeps): Promise<ImportResult> {
  const before = words(existing.text);
  const after = words(text);
  if (!containsPost(after, before)) {
    return { status: "error", message: "Le texte collé ne contient pas le post déjà importé : colle le fil complet, ce post compris." };
  }
  if (after.length <= before.length) return { status: "already_imported", item: existing };
  // Le texte devient celui que l'utilisateur colle : il perd le niveau « crédible » du post récupéré.
  const source = await manualSource(domainOf(existing.canonicalUrl!), existing.canonicalUrl, null, null, deps);
  const item: KnowledgeItem = { ...existing, sourceId: source.id, text, simhash: simhash(text), status: "pending" };
  const previousText = await deps.repo.readText(existing);
  await deps.repo.replaceItemText(existing, item);
  return { status: "replaced", item, previousText, analyzed: existing.status === "classified" };
}

/** Mots d'un texte, sans les liens : X les raccourcit ou les affiche autrement d'une copie à l'autre. */
const words = (s: string): string[] =>
  s.normalize("NFKC").toLowerCase().replace(/\S*(?::\/\/|\.[a-z]{2,}\/)\S*/g, " ").match(/[\p{L}\p{N}]+/gu) ?? [];

/** Vrai si l'essentiel des suites de trois mots du post se retrouve dans le texte. */
function containsPost(text: string[], post: string[]): boolean {
  const haystack = ` ${text.join(" ")} `;
  const size = Math.min(3, post.length);
  const grams = post.slice(0, post.length - size + 1).map((_, i) => ` ${post.slice(i, i + size).join(" ")} `);
  return grams.length > 0 && grams.filter((g) => haystack.includes(g)).length >= grams.length * 0.7;
}

/** `extracted` nul : page sans article ; la redirection reste à vérifier avant de le dire. */
async function fetchArticle(url: string, deps: ImportDeps): Promise<{ url: string; extracted: Extracted | null } | { error: string } | { unsupported: string }> {
  let res;
  try {
    res = await deps.fetch(url);
  } catch (e) {
    return { error: `Page injoignable : ${e instanceof Error ? e.message : String(e)}` };
  }
  if (res.status < 200 || res.status >= 300) return { error: `La page a répondu ${res.status}.` };
  // Une adresse sans « .pdf » peut mener à un PDF (arxiv.org/pdf/…) : lu comme une page, il coûterait un appel pour du binaire.
  if (/^\s*%PDF-/.test(res.body)) return { unsupported: PDF_HELP };
  if (res.body.slice(0, 1000).includes("\u0000")) return { error: "Ce lien mène à un fichier, pas à une page que BBL sait lire." };
  const finalUrl = canonicalUrl(res.finalUrl || url);
  return { url: finalUrl, extracted: extractArticle(deps.parseHtml(res.body, finalUrl)) };
}

/**
 * Source manuelle par domaine, éditeur et identité : niveau A si le catalogue reconnaît l'éditeur, B pour une
 * personne du catalogue non retirée, « fiable » si l'utilisateur l'a choisie (au moins B), sinon C.
 */
async function manualSource(domain: string | null, url: string | null, person: Person | null, key: string | null,
  deps: ImportDeps): Promise<Source> {
  const product = (url && publisherFor(url)?.name) || null;
  // Un texte collé ou sans adresse n'a pas de clé : il reste anonyme.
  const identity = product ? { url: null, trustLevel: "A" as const, userTrusted: false }
    : await sourceIdentity(person, key, (k) => deps.repo.findChoice(k));
  const mark = identity.url ?? (!product && url ? UNKEYED_SOURCE : null);
  const found = await deps.repo.findManualSource(domain, product, mark);
  if (found) return found;
  const source: Source = {
    id: deps.newId(), kind: "manual", url: mark ?? (url ? new URL(url).origin : null), domain, product,
    trustLevel: identity.trustLevel, userTrusted: identity.userTrusted,
  };
  await deps.repo.insertSource(source);
  return source;
}
