import { z } from "zod";
import { frenchSpaces } from "../lesson/course";
import type { Question } from "./quiz";

export type ShortQuestion = Extract<Question, { kind: "short" }>;

/** Ce que le Correcteur rend : un jugement par point exigé, le verdict se calcule ici. */
export const GradeDraft = z.object({
  grades: z.array(z.object({
    ref: z.string(),
    met: z.array(z.boolean()),
    /** La réponse affirme quelque chose de faux, contraire aux passages. */
    error: z.boolean(),
    feedback: z.string().min(1).max(1200),
  })),
});
export type GradeDraft = z.infer<typeof GradeDraft>;

export interface Grade {
  correct: boolean;
  /** Un booléen par point exigé. */
  met: boolean[];
  feedback: string;
}

export interface ToGrade {
  question: ShortQuestion;
  answer: string;
}

// En JSON, un texte ne peut pas imiter un titre de section.
const quoted = (s: string) => JSON.stringify(s);

export function buildGradeInput(items: ToGrade[]): string {
  return items.map(({ question: q, answer }, i) => [
    `## R${i + 1}`,
    `Question : ${quoted(q.question)}`,
    ...(q.material ? [`Texte à examiner : ${quoted(q.material)}`] : []),
    "Passages du cours :",
    ...q.support.map((s) => `- ${quoted(s.text)}${s.quote ? ` Citation : ${quoted(s.quote.text)}` : ""}`),
    `Réponse attendue : ${quoted(q.expected)}`,
    "Points exigés :",
    ...q.criteria.map((c, n) => `${n + 1}. ${quoted(c)}`),
    `Réponse de la personne : ${quoted(answer)}`,
  ].join("\n")).join("\n\n");
}

/** Notes par identifiant de question, ou null si une réponse n'a pas été jugée en entier. */
export function toGrades(draft: GradeDraft, items: ToGrade[]): Record<string, Grade> | null {
  const grades: Record<string, Grade> = {};
  for (const [i, { question }] of items.entries()) {
    const g = draft.grades.find((x) => x.ref.trim().toUpperCase() === `R${i + 1}`);
    if (!g || g.met.length !== question.criteria.length) return null;
    grades[question.id] = { correct: !g.error && g.met.every(Boolean), met: g.met, feedback: frenchSpaces(g.feedback) };
  }
  return grades;
}
