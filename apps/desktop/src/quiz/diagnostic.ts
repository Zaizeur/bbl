import { z } from "zod";
import type { Course } from "../lesson/course";
import type { Db } from "../queue/task-queue";
import { isCorrect, MIN_QUESTIONS, type Answers, type Question } from "./quiz";

export const DIAGNOSTIC_MIN = 3;
export const DIAGNOSTIC_MAX = 5;
/** « Je ne sais pas » : aucune réponse possible ne vaut -1. */
export const UNKNOWN = -1;

/** Format JSON de la colonne mastery.diagnostic. */
export const Diagnostic = z.object({
  at: z.string(),
  lessonId: z.string(),
  /** Questions posées : le quiz noté ne les repose pas, ni celui-ci ni un suivant. */
  asked: z.array(z.object({ id: z.string(), question: z.string(), material: z.string().nullable(), correct: z.boolean() })),
  /** Titres des parties du cours déjà sues. */
  known: z.array(z.string()),
});
export type Diagnostic = z.infer<typeof Diagnostic>;

export async function readDiagnostic(db: Db, skillId: string): Promise<Diagnostic | null> {
  const [row] = await db.all<{ diagnostic: string | null }>("SELECT diagnostic FROM mastery WHERE skill_id = ?", [skillId]);
  try {
    return Diagnostic.safeParse(JSON.parse(row?.diagnostic ?? "null")).data ?? null;
  } catch {
    return null;
  }
}

/** Parties du cours que la question interroge. */
const partsOf = (q: Question, course: Course) =>
  course.concept.filter((part) => part.passages.some((p) => q.support.some((s) => s.text.endsWith(p.text)))).map((part) => part.heading);

/**
 * 3 à 5 questions corrigées en code, d'abord une par partie du cours.
 * Il doit rester de quoi faire un quiz noté, sinon pas de diagnostic.
 */
export function pickDiagnostic(questions: Question[], course: Course): Question[] {
  const max = Math.min(DIAGNOSTIC_MAX, questions.length - MIN_QUESTIONS);
  const seen = new Set<string>();
  const first: Question[] = [];
  const rest: Question[] = [];
  for (const q of questions.filter((q) => q.kind !== "short")) {
    const fresh = partsOf(q, course).filter((h) => !seen.has(h));
    fresh.forEach((h) => seen.add(h));
    (fresh.length > 0 ? first : rest).push(q);
  }
  const picked = [...first, ...rest].slice(0, Math.max(0, max));
  return picked.length >= DIAGNOSTIC_MIN ? picked : [];
}

/** Une partie est sue quand elle a été interrogée et que rien n'y a été raté. */
export function assess(questions: Question[], course: Course, answers: Answers): Pick<Diagnostic, "asked" | "known"> {
  const asked = questions.map((q) => ({ id: q.id, question: q.question, material: q.material, correct: isCorrect(q, answers[q.id]) }));
  const results = questions.flatMap((q, i) => partsOf(q, course).map((heading) => ({ heading, correct: asked[i]!.correct })));
  const missed = new Set(results.filter((r) => !r.correct).map((r) => r.heading));
  return { asked, known: [...new Set(results.map((r) => r.heading))].filter((h) => !missed.has(h)) };
}
