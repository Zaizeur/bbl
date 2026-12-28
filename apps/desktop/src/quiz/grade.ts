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
  /** Une entrée par raisonnement écrit sur une réponse fausse. */
  explanations: z.array(z.object({ ref: z.string(), feedback: z.string().min(1).max(1200) })),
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
  /** Présent quand la personne conteste la note déjà donnée à cette réponse. */
  contest?: { previous: Grade; argument: string };
}

/** Réponse fausse à une question à choix ou d'ordre, avec ce que la personne s'est dit. */
export interface ToExplain {
  question: Extract<Question, { kind: "choice" | "order" }>;
  answer: number | number[];
  reasoning: string;
}

// En JSON, un texte ne peut pas imiter un titre de section.
const quoted = (s: string) => JSON.stringify(s);

const heading = (q: Question) => [
  `Question : ${quoted(q.question)}`,
  ...(q.material ? [`Texte à examiner : ${quoted(q.material)}`] : []),
  "Passages du cours :",
  ...q.support.map((s) => `- ${quoted(s.text)}${s.quote ? ` Citation : ${quoted(s.quote.text)}` : ""}`),
];

function given({ question: q, answer }: ToExplain): string[] {
  if (q.kind === "order") {
    const steps = (order: number[]) => order.map((i) => quoted(q.steps[i]!.text)).join(" puis ");
    return [`Ordre attendu : ${steps(q.steps.map((_, i) => i))}`, `Ordre proposé par la personne : ${steps(answer as number[])}`];
  }
  const chosen = q.options[answer as number]!;
  const right = q.options.find((o) => o.correct)!;
  return [
    `Réponse choisie (fausse) : ${quoted(chosen.text)} Pourquoi elle est fausse : ${quoted(chosen.why)}`,
    `Bonne réponse : ${quoted(right.text)} Pourquoi : ${quoted(right.why)}`,
  ];
}

export function buildGradeInput(items: ToGrade[], explain: ToExplain[] = []): string {
  return [
    ...items.map(({ question: q, answer, contest }, i) => [
      `## R${i + 1}`,
      ...heading(q),
      `Réponse attendue : ${quoted(q.expected)}`,
      "Points exigés :",
      ...q.criteria.map((c, n) => `${n + 1}. ${quoted(c)}`),
      `Réponse de la personne : ${quoted(answer)}`,
      ...(contest ? [
        `Note déjà donnée : ${contest.previous.met.map((m, n) => `point ${n + 1} ${m ? "validé" : "manqué"}`).join(", ")}. Retour : ${quoted(contest.previous.feedback)}`,
        `Contestation de la personne : ${quoted(contest.argument)}`,
      ] : []),
    ].join("\n")),
    ...explain.map((e, i) => [`## E${i + 1}`, ...heading(e.question), ...given(e), `Raisonnement de la personne : ${quoted(e.reasoning)}`].join("\n")),
  ].join("\n\n");
}

const byRef = <T extends { ref: string }>(list: T[], ref: string) => list.find((x) => x.ref.trim().toUpperCase() === ref);

/** Notes par identifiant de question, ou null si une réponse n'a pas été jugée en entier. */
export function toGrades(draft: GradeDraft, items: ToGrade[]): Record<string, Grade> | null {
  const grades: Record<string, Grade> = {};
  for (const [i, { question }] of items.entries()) {
    const g = byRef(draft.grades, `R${i + 1}`);
    if (!g || g.met.length !== question.criteria.length) return null;
    grades[question.id] = { correct: !g.error && g.met.every(Boolean), met: g.met, feedback: frenchSpaces(g.feedback) };
  }
  return grades;
}

/** Explications ciblées par identifiant de question ; une absente ne bloque pas la correction. */
export function toNotes(draft: GradeDraft, explain: ToExplain[]): Record<string, string> {
  return Object.fromEntries(explain.flatMap(({ question }, i) => {
    const e = byRef(draft.explanations ?? [], `E${i + 1}`);
    return e ? [[question.id, frenchSpaces(e.feedback)]] : [];
  }));
}
