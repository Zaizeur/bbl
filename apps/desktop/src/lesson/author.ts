import { normalizeForQuote } from "@bbl/import";
import type { LlmRoute, Provider } from "@bbl/contracts";
import { allPassages, CourseDraft, frenchSpaces, shortDraft, type Course, type DraftPassage, type Figure, type Passage, type Proof } from "./course";
import { buildAuthorInput, isBlockedExample, isBlockedQuote, isCopied, uninert, usableClaims, usableItems, type Dossier } from "./dossier";
import { AUTHOR_COURSE_PROMPT_VERSION, AUTHOR_COURSE_SYSTEM_PROMPT } from "./prompt";

/** Au-delà de cette part de passages retirés, le cours n'est plus lisible ni digne de confiance. */
const MAX_REJECTED = 1 / 3;
const MIN_QUOTE_CHARS = 12;

export interface CheckedCourse {
  course: Course;
  /** Passages retirés : aucune de leurs preuves ne tient. */
  rejected: DraftPassage[];
  /** Titres des schémas retirés : sans preuve, chiffre absent de la preuve, ou comparaison à une seule colonne. */
  rejectedFigures: string[];
  /** Raison de refuser le cours entier, ou null. */
  refusal: string | null;
}

/**
 * Nombres d'un texte, chacun avec ses lectures possibles : « 1,125 » vaut 1.125 en français et 1125 en anglais.
 * Deux nombres concordent dès qu'une lecture est commune.
 */
export const numbersIn = (s: string): string[][] =>
  (s.match(/\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)|\d+(?:[.,]\d+)*/g) ?? []).map((n) => {
    if (/\s/.test(n)) return [n.replace(/\s/g, "")];
    const decimal = n.replace(/,/g, ".");
    return /^[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(n) ? [decimal, n.replace(/[.,]/g, "")] : [decimal];
  });

/**
 * Retire d'un texte les noms de version (« GPT-5.5 ») lus dans les titres du dossier : ce sont des noms, pas des chiffres à prouver.
 * Un autre numéro de version reste contrôlé.
 */
export function withoutKnownVersions(text: string, titles: string[]): string {
  // Numéro collé par un tiret ou à point (« GPT-5 », « Opus 5.6 »), jamais suivi d'une unité : « Top 10 » ou « Save 90 % » restent des chiffres.
  const names = titles.flatMap((t) => t.match(/(?<![\p{L}\d])\p{Lu}[\p{L}-]*(?:-\d+(?:\.\d+)*|[ \u00a0]\d+(?:\.\d+)+)(?![.,]?\d|[ \u00a0\u202f]?[%$€]|\p{L})/gu) ?? []).sort((a, b) => b.length - a.length);
  return names.reduce((s, name) => {
    const pattern = name.replace(/\./g, "\\.").replace(/[ \u00a0-](?=\d)/, "[ \\u00a0-]");
    return s.replace(new RegExp(`(?<![\\p{L}\\d])${pattern}(?![.,]?\\d|[ \\u00a0\\u202f]\\d{3}(?!\\d)|[ \\u00a0\\u202f]?[%$€]|\\p{L})`, "giu"), " ; ");
  }, text);
}

/** « étapes 3 et 5 » d'un schéma ordonné renvoie à ses propres éléments : rien à prouver. Une liste n'est lue qu'au pluriel, fermée par « et », « ou » ou « à ». */
const STEP_NUMBERS = /(?<![\p{L}\d])(?:étapes[ \u00a0]+\d+(?:[ \u00a0]*,[ \u00a0]*\d+)*[ \u00a0]+(?:et|à|ou)[ \u00a0]+\d+|étape[ \u00a0]+\d+)(?![.,]?\d|[ \u00a0\u202f]*[%$€])/giu;
const withoutStepNumbers = (text: string, count: number) =>
  text.replace(STEP_NUMBERS, (m) => (m.match(/\d+/g)!.every((n) => Number(n) >= 1 && Number(n) <= count) ? "étape" : m));

/** Contrôle des preuves (code, gratuit) : numéros connus, extraits présents mot pour mot, aucun point à ne pas affirmer. */
export function checkCourse(draft: CourseDraft, d: Dossier): CheckedCourse {
  const claims = new Map(usableClaims(d).map((c, i) => [`A${i + 1}`, c]));
  const texts = usableItems(d).map((i) => ({ id: i.id, text: normalizeForQuote(i.text) }));
  const titles = [d.skill.title, ...usableItems(d).map((i) => i.title)];
  const rejected: DraftPassage[] = [];
  const rejectedFigures: string[] = [];

  const findQuote = (raw: string): Proof["quote"] => {
    const text = normalizeForQuote(raw).replace(/^["']|["']$/g, "").replace(/(\.\.\.|…)$/, "").trim();
    const item = text.length >= MIN_QUOTE_CHARS ? texts.find((t) => t.text.includes(text)) : undefined;
    return item && !isBlockedQuote(text, d) ? { itemId: item.id, text } : null;
  };
  const prove = (p: Pick<DraftPassage, "refs" | "quote">): Proof => ({
    claimIds: [...new Set(p.refs.flatMap((r) => claims.get(r.trim().toUpperCase())?.id ?? []))],
    quote: p.quote?.trim() ? findQuote(p.quote) : null,
  });
  /** Sans clôture Markdown ; un extrait recopié qui recoupe un point à ne pas affirmer est retiré. */
  const cleanExample = (raw: string): string | null => {
    const fenced = /^\s*```(?:[^\n`]*\n)?([\s\S]*?)```\s*$/.exec(raw);
    const example = uninert((fenced ? fenced[1]! : raw).replace(/^(?:[ \t]*\n)+/, "").trimEnd());
    return !example.trim() || (isCopied(example, d) && isBlockedExample(example, d)) ? null : example;
  };
  const check = (list: (DraftPassage & { example?: string | null; before?: string })[]): Passage[] =>
    list.flatMap((p) => {
      const { claimIds, quote } = prove(p);
      if ((p.refs.length > 0 || p.quote?.trim()) && claimIds.length === 0 && !quote) {
        rejected.push(p);
        return [];
      }
      return [{ text: p.text, claimIds, quote, example: cleanExample(p.example ?? ""), before: p.before ?? null }];
    });

  const checkFigure = ({ refs, quote: raw, ...shape }: CourseDraft["concept"][number]["figure"]): Figure | null => {
    const proof = prove({ refs, quote: raw });
    const evidence = [...claims.values()].filter((c) => proof.claimIds.includes(c.id)).flatMap((c) => [c.text, c.quote]);
    if (proof.quote) evidence.push(proof.quote.text);
    const known = new Set(evidence.flatMap(numbersIn).flat());
    const shown = [shape.title, shape.caption, ...shape.nodes.flatMap((n) => [n.label, n.detail ?? "", n.group ?? ""])].map((s) => withoutKnownVersions(s, titles))
      .map((s) => (shape.kind === "steps" || shape.kind === "cycle" ? withoutStepNumbers(s, shape.nodes.length) : s));
    const ok = evidence.length > 0 && shown.flatMap(numbersIn).every((readings) => readings.some((n) => known.has(n)))
      && (shape.kind !== "compare" || shape.nodes.every((n) => n.group?.trim()) && new Set(shape.nodes.map((n) => n.group)).size > 1);
    if (!ok) rejectedFigures.push(shape.title);
    return ok ? { ...shape, ...proof } : null;
  };

  const course: Course = {
    objectives: draft.objectives,
    why: check(draft.why),
    concept: draft.concept.map((c) => ({ ...c, passages: check(c.passages), figure: checkFigure(c.figure) })).filter((c) => c.passages.length > 0),
    beforeAfter: check(draft.beforeAfter),
    pitfalls: check(draft.pitfalls),
    essentials: check(draft.essentials),
    reviewed: null,
  };
  const kept = allPassages(course).length;
  const sourced = course.concept.some((c) => c.passages.some((p) => p.claimIds.length > 0 || p.quote));
  const refusal = rejected.length > (kept + rejected.length) * MAX_REJECTED
    ? `Cours refusé : ${rejected.length} passages sur ${kept + rejected.length} citent une preuve introuvable dans tes sources.`
    : !sourced ? "Cours refusé : ses explications ne s'appuient sur aucune de tes sources." : null;
  return { course: frenchSpaces(course), rejected, rejectedFigures, refusal };
}

export type AuthorResult =
  | { ok: true; course: Course; rejected: DraftPassage[]; model: string }
  | { ok: false; error: "cli_error" | "invalid_schema" | "rate_limited" | "cancelled" | "refused"; message: string; resumeAt?: string };

/** Un appel à l'Auteur, puis le contrôle des preuves en code. */
export async function runAuthor(d: Dossier, deps: { provider: Provider; route: LlmRoute; maxParts?: number }): Promise<AuthorResult> {
  const res = await deps.provider.call({
    agent: "author", promptVersion: AUTHOR_COURSE_PROMPT_VERSION, route: deps.route,
    systemPrompt: AUTHOR_COURSE_SYSTEM_PROMPT, input: buildAuthorInput(d), schema: deps.maxParts ? shortDraft(deps.maxParts) : CourseDraft,
  });
  if (!res.ok) return res;
  const { course, rejected, refusal } = checkCourse(res.value, d);
  if (refusal) return { ok: false, error: "refused", message: refusal };
  return { ok: true, course, rejected, model: res.usage.model ?? deps.route.model };
}
