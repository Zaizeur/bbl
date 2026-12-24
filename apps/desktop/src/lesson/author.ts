import { normalizeForQuote } from "@bbl/import";
import type { LlmRoute, Provider } from "@bbl/contracts";
import { allPassages, CourseDraft, type Course, type DraftPassage, type Passage } from "./course";
import { buildAuthorInput, isBlockedQuote, usableClaims, usableItems, type Dossier } from "./dossier";
import { AUTHOR_COURSE_PROMPT_VERSION, AUTHOR_COURSE_SYSTEM_PROMPT } from "./prompt";

/** Au-delà de cette part de passages retirés, le cours n'est plus lisible ni digne de confiance. */
const MAX_REJECTED = 1 / 3;
const MIN_QUOTE_CHARS = 12;

export interface CheckedCourse {
  course: Course;
  /** Passages retirés : aucune de leurs preuves ne tient. */
  rejected: DraftPassage[];
  /** Raison de refuser le cours entier, ou null. */
  refusal: string | null;
}

/** Contrôle des preuves (code, gratuit) : numéros connus, extraits présents mot pour mot, aucun point à ne pas affirmer. */
export function checkCourse(draft: CourseDraft, d: Dossier): CheckedCourse {
  const claims = new Map(usableClaims(d).map((c, i) => [`A${i + 1}`, c.id]));
  const texts = usableItems(d).map((i) => ({ id: i.id, text: normalizeForQuote(i.text) }));
  const rejected: DraftPassage[] = [];

  const findQuote = (raw: string): Passage["quote"] => {
    const text = normalizeForQuote(raw).replace(/^["']|["']$/g, "").replace(/(\.\.\.|…)$/, "").trim();
    const item = text.length >= MIN_QUOTE_CHARS ? texts.find((t) => t.text.includes(text)) : undefined;
    return item && !isBlockedQuote(text, d) ? { itemId: item.id, text } : null;
  };
  const check = (list: (DraftPassage & { example?: string | null; before?: string })[]): Passage[] =>
    list.flatMap((p) => {
      const claimIds = [...new Set(p.refs.flatMap((r) => claims.get(r.trim().toUpperCase()) ?? []))];
      const claimed = p.quote?.trim() ? p.quote : null;
      const quote = claimed ? findQuote(claimed) : null;
      if ((p.refs.length > 0 || claimed) && claimIds.length === 0 && !quote) {
        rejected.push(p);
        return [];
      }
      return [{ text: p.text, claimIds, quote, example: p.example?.trim() ? p.example : null, before: p.before ?? null }];
    });

  const course: Course = {
    objectives: draft.objectives,
    why: check(draft.why),
    concept: draft.concept.map((c) => ({ heading: c.heading, passages: check(c.passages) })).filter((c) => c.passages.length > 0),
    beforeAfter: check(draft.beforeAfter),
    pitfalls: check(draft.pitfalls),
    essentials: check(draft.essentials),
  };
  const kept = allPassages(course).length;
  const sourced = course.concept.some((c) => c.passages.some((p) => p.claimIds.length > 0 || p.quote));
  const refusal = rejected.length > (kept + rejected.length) * MAX_REJECTED
    ? `Cours refusé : ${rejected.length} passages sur ${kept + rejected.length} citent une preuve introuvable dans tes sources.`
    : !sourced ? "Cours refusé : ses explications ne s'appuient sur aucune de tes sources." : null;
  return { course, rejected, refusal };
}

export type AuthorResult =
  | { ok: true; course: Course; rejected: DraftPassage[]; model: string }
  | { ok: false; error: "cli_error" | "invalid_schema" | "rate_limited" | "cancelled" | "refused"; message: string; resumeAt?: string };

/** Un appel à l'Auteur, puis le contrôle des preuves en code. */
export async function runAuthor(d: Dossier, deps: { provider: Provider; route: LlmRoute }): Promise<AuthorResult> {
  const res = await deps.provider.call({
    agent: "author", promptVersion: AUTHOR_COURSE_PROMPT_VERSION, route: deps.route,
    systemPrompt: AUTHOR_COURSE_SYSTEM_PROMPT, input: buildAuthorInput(d), schema: CourseDraft,
  });
  if (!res.ok) return res;
  const { course, rejected, refusal } = checkCourse(res.value, d);
  if (refusal) return { ok: false, error: "refused", message: refusal };
  return { ok: true, course, rejected, model: res.usage.model ?? deps.route.model };
}
