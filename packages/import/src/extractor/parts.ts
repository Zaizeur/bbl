import { bag } from "../relations/candidates";
import type { SqlDb } from "../repo";
import { bareQuote } from "./quotes";
import type { ExtractedClaim, ExtractorOutput } from "./schema";

/** Jusqu'ici, un contenu est lu en un seul appel. */
export const SINGLE_CHARS = 40_000;
/** Taille visée d'une partie. Plus grande, l'Extracteur atteint ses 30 affirmations avant la fin et des faits se perdent. */
export const PART_CHARS = 30_000;
/** Appels faits sans rien demander ; au-delà, la personne choisit de lire la suite. */
export const MAX_AUTO_PARTS = 10;
/** Longueur lue par les versions de BBL qui coupaient les textes : le reste d'un contenu déjà analysé n'a jamais été lu. */
export const LEGACY_READ_CHARS = 60_000;

export interface Part {
  start: number;
  end: number;
  state: "read" | "failed";
  /** Null : passage déjà connu, aucun appel n'a été fait. */
  output: ExtractorOutput | null;
}

/** Parties qui ont coûté un appel : ce sont elles que le plafond compte. */
export const paidParts = (parts: Part[]) => parts.filter((p) => p.output || p.state === "failed").length;

export async function loadParts(db: SqlDb, itemId: string): Promise<Part[]> {
  const rows = await db.all("SELECT start_at, end_at, state, output FROM item_part WHERE item_id = ? ORDER BY start_at", [itemId]);
  return rows.map((r) => {
    const output = r.output ? (JSON.parse(r.output as string) as ExtractorOutput) : null;
    return { start: r.start_at as number, end: r.end_at as number, state: r.state as Part["state"], output };
  });
}

/** Une seule écriture : la partie est gardée en entier ou pas du tout. */
export async function savePart(db: SqlDb, itemId: string, p: Part): Promise<void> {
  // Le contenu a pu être supprimé pendant l'appel.
  await db.run("INSERT OR REPLACE INTO item_part (item_id, start_at, end_at, state, output) SELECT id, ?, ?, ?, ? FROM knowledge_item WHERE id = ?",
    [p.start, p.end, p.state, p.output ? JSON.stringify(p.output) : null, itemId]);
}

/** Fin de la partie qui commence à `start` : parts égales, coupées entre deux paragraphes si possible, sinon deux lignes ou deux phrases. */
function cut(text: string, start: number, end: number): number {
  const left = end - start;
  if (left <= PART_CHARS) return end;
  const size = Math.ceil(left / Math.ceil(left / PART_CHARS));
  const target = start + size;
  for (const mark of ["\n\n", "\n", ". ", " "]) {
    const at = text.lastIndexOf(mark, target - mark.length);
    if (at > start + size * 0.75) return at + mark.length;
  }
  // Ne jamais couper un emoji en deux.
  return /[\uDC00-\uDFFF]/.test(text[target]!) ? target - 1 : target;
}

type Span = { start: number; end: number };

/** Passages sans ligne : jamais lus. */
function gaps(length: number, parts: Span[]): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const p of parts) {
    if (p.start > at) out.push({ start: at, end: p.start });
    at = Math.max(at, p.end);
  }
  if (at < length) out.push({ start: at, end: length });
  return out;
}

/** Prochaine partie à lire, ou null si tout a une ligne. */
export function nextPart(text: string, parts: Span[]): Span | null {
  const [gap] = gaps(text.length, parts);
  return gap ? { start: gap.start, end: cut(text, gap.start, gap.end) } : null;
}

/** Ce qui a vraiment été lu d'un contenu, pour comparer avec sa nouvelle version. */
export async function readText(db: SqlDb, item: { id: string; text: string; status: string }): Promise<string> {
  if (item.text.length <= SINGLE_CHARS) return item.text;
  const parts = await loadParts(db, item.id);
  if (parts.length === 0) return item.status === "classified" ? item.text.slice(0, LEGACY_READ_CHARS) : "";
  return parts.filter((p) => p.state === "read").map((p) => item.text.slice(p.start, p.end)).join("\n");
}

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
/** Vrai si chaque ligne du passage était déjà dans le texte lu auparavant : une page relue ne repaie que ce qui a changé. */
export function alreadyRead(passage: string, before: string): boolean {
  const known = new Set(lines(before));
  return lines(passage).every((l) => known.has(l));
}

type Known = Pick<ExtractedClaim, "text" | "quote">;

const NEGATION = /(^|[^\p{L}])(ne|n['’]|pas|jamais|aucune?|sans|non)(?=$|[^\p{L}]|\p{L})/iu;
const figures = (s: string) => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).sort().join(" ");
const print = (c: Known) => ({ quote: bareQuote(c.quote), words: bag(c.text), figures: figures(c.text), not: NEGATION.test(c.text) });
type Print = ReturnType<typeof print>;

/** Redite d'une partie à l'autre : même citation, ou presque les mêmes mots avec les mêmes chiffres et la même négation. */
function repeats(a: Print, b: Print): boolean {
  if (a.quote.includes(b.quote) || b.quote.includes(a.quote)) return true;
  if (a.figures !== b.figures || a.not !== b.not) return false;
  let inter = 0;
  for (const w of a.words) if (b.words.has(w)) inter++;
  return inter / (a.words.size + b.words.size - inter || 1) >= 0.8;
}

/**
 * Réunit les réponses des parties en une seule. La compétence vient de la première partie qui apprend quelque chose,
 * le résumé de la dernière (il reprend les précédents), l'intérêt de la partie la mieux notée.
 * `known` : affirmations déjà enregistrées, à ne pas redire.
 */
export function mergeParts(parts: Part[], known: Known[] = []): ExtractorOutput | null {
  const outputs = parts.flatMap((p) => p.output ?? []);
  if (outputs.length === 0) return null;
  const useful = outputs.filter((o) => o.claims.length > 0);
  const lead = useful[0] ?? outputs[0]!;
  const worth = (o: ExtractorOutput) => o.relevance.profile + o.relevance.actionability;
  const best = (useful.length > 0 ? useful : outputs).reduce((a, b) => (worth(b) > worth(a) ? b : a));
  const seen = known.map(print);
  const claims: ExtractedClaim[] = [];
  for (const o of outputs) {
    // Deux affirmations d'une même partie peuvent partager leur citation : seules les autres parties comptent.
    const fresh = o.claims.map((c) => ({ c, p: print(c) })).filter(({ p }) => !seen.some((s) => repeats(p, s)));
    claims.push(...fresh.map((f) => f.c));
    seen.push(...fresh.map((f) => f.p));
  }
  return { ...lead, summary: outputs.at(-1)!.summary, relevance: best.relevance, claims };
}

/** Appels à prévoir pour un contenu qu'on importe. */
export function plannedCalls(text: string): number {
  if (text.length <= SINGLE_CHARS) return 1;
  return Math.min(MAX_AUTO_PARTS, Math.ceil(text.length / PART_CHARS));
}

/** Où en est la lecture d'un contenu long, pour l'écran. */
export interface Reading {
  /** Appels faits, et appels prévus sans rien demander. */
  done: number;
  planned: number;
  /** Part du texte lue, de 0 à 100. */
  percent: number;
  /** Appels qu'il faudrait pour lire le reste ; 0 si tout est lu. */
  left: number;
  /** Premiers mots du passage non lu. */
  from: string | null;
}

/** Contenus trop longs pour un seul appel. Longueurs en caractères de SQLite : à quelques emojis près, celles du texte. */
export async function listReadings(db: SqlDb): Promise<Map<string, Reading>> {
  const out = new Map<string, Reading>();
  const items = await db.all("SELECT id, status, length(text) AS size FROM knowledge_item WHERE status IN ('pending','classified') AND length(text) > ?", [SINGLE_CHARS]);
  if (items.length === 0) return out;
  const rows = await db.all("SELECT item_id, start_at, end_at, state, output IS NOT NULL AS paid FROM item_part ORDER BY start_at", []);
  for (const item of items) {
    const size = item.size as number;
    let parts = rows.filter((r) => r.item_id === item.id)
      .map((r) => ({ start: r.start_at as number, end: r.end_at as number, state: r.state as string, paid: Boolean(r.paid) || r.state === "failed" }));
    if (parts.length === 0 && item.status === "classified") parts = [{ start: 0, end: LEGACY_READ_CHARS, state: "read", paid: false }];
    const read = parts.filter((p) => p.state === "read");
    const unread = gaps(size, read);
    const calls = (spans: Span[]) => spans.reduce((n, s) => n + Math.ceil((s.end - s.start) / PART_CHARS), 0);
    const missing = unread.reduce((n, s) => n + s.end - s.start, 0);
    const done = parts.filter((p) => p.paid).length;
    const [start] = unread;
    const from = start && item.status === "classified"
      ? (await db.all("SELECT substr(text, ?, 200) AS t FROM knowledge_item WHERE id = ?", [start.start + 1, item.id as string]))[0]?.t as string : null;
    out.set(item.id as string, {
      done, planned: Math.max(done, Math.min(done + calls(gaps(size, parts)), MAX_AUTO_PARTS)),
      // Jamais « 100 % » tant qu'il manque un passage.
      percent: missing > 0 ? Math.min(99, Math.floor((100 * (size - missing)) / size)) : 100,
      left: calls(unread), from: from ? from.replace(/\s+/g, " ").trim().slice(0, 80) : null,
    });
  }
  return out;
}

/** Prépare la lecture de la suite d'un contenu déjà analysé ; rend la tâche à mettre en file, ou null s'il n'y a rien à lire. */
export async function planMore(db: SqlDb, itemId: string): Promise<{ itemId: string; limit: number; replaced: { claimIds: string[]; settledIds: string[] } } | null> {
  const [item] = await db.all("SELECT status, text FROM knowledge_item WHERE id = ?", [itemId]);
  const text = (item?.text as string) ?? "";
  if (item?.status !== "classified" || text.length <= SINGLE_CHARS) return null;
  await db.run("DELETE FROM item_part WHERE item_id = ? AND state = 'failed'", [itemId]);
  let parts = await loadParts(db, itemId);
  if (parts.length === 0) {
    await savePart(db, itemId, { start: 0, end: Math.min(LEGACY_READ_CHARS, text.length), state: "read", output: null });
    parts = await loadParts(db, itemId);
  }
  if (!nextPart(text, parts)) return null;
  const claimIds = (await db.all("SELECT id FROM claim WHERE item_id = ?", [itemId])).map((c) => c.id as string);
  return { itemId, limit: paidParts(parts) + MAX_AUTO_PARTS, replaced: { claimIds, settledIds: claimIds } };
}
