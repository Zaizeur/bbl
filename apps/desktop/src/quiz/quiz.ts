import { normalizeForQuote } from "@bbl/import";
import { z } from "zod";
import { numbersIn } from "../lesson/author";
import { allPassages, frenchSpaces, type Course, type Passage } from "../lesson/course";
import { excludedClaims, isUsable, type Dossier } from "../lesson/dossier";
import { isUnsafe } from "../lesson/lessons";

export const PASS_SCORE = 0.8;
/** En dessous, un résultat ne dit plus rien de la maîtrise. */
export const MIN_QUESTIONS = 5;
const MAX_REJECTED = 1 / 3;
/** Une bonne réponse bien plus longue que les autres se devine sans réfléchir. */
const MAX_LENGTH_RATIO = 1.5;
/** Part des mots d'un point interdit à partir de laquelle un texte le reprend. */
const ECHO = 0.7;

const DraftBase = z.object({
  level: z.enum(["recall", "apply", "analyze"]),
  question: z.string().min(1).max(800),
  /** Prompt, config ou récit à examiner. */
  material: z.string().max(2000).nullable(),
  /** Passages du cours qui prouvent la bonne réponse (« P1 »). */
  refs: z.array(z.string()).max(6),
  explanation: z.string().min(1).max(1500),
  example: z.string().min(1).max(800),
});
const Choices = z.array(z.object({ text: z.string().min(1).max(600), correct: z.boolean(), why: z.string().min(1).max(900) })).length(4);
const Steps = z.array(z.object({ text: z.string().min(1).max(300), why: z.string().min(1).max(600) })).min(3).max(6);

const Short = {
  /** Réponse modèle, montrée à la correction. */
  expected: z.string().min(1).max(600),
  /** Points sans lesquels la réponse est fausse. */
  criteria: z.array(z.string().min(1).max(250)).min(1).max(3),
};

/** Le quiz tel que le modèle le rend : rien n'est encore contrôlé. */
export const QuizDraft = z.object({
  choices: z.array(DraftBase.extend({ options: Choices })).min(3).max(12),
  orders: z.array(DraftBase.extend({ steps: Steps })).max(2),
  shorts: z.array(DraftBase.extend(Short)).max(3),
});
export type QuizDraft = z.infer<typeof QuizDraft>;

const Base = DraftBase.omit({ refs: true }).extend({
  id: z.string(),
  /** Passages du cours qui prouvent la réponse, avec leurs propres preuves. */
  support: z.array(z.object({
    text: z.string(), claimIds: z.array(z.string()), quote: z.object({ itemId: z.string(), text: z.string() }).nullable(),
  })).min(1),
});
/** Question contrôlée. Elle se suffit à elle-même : une carte de révision la garde entière. */
export const Question = z.discriminatedUnion("kind", [
  Base.extend({ kind: z.literal("choice"), options: Choices }),
  Base.extend({ kind: z.literal("order"), steps: Steps }),
  Base.extend({ kind: z.literal("short"), ...Short }),
]);
export type Question = z.infer<typeof Question>;

/** Format JSON de la colonne lesson.quiz. */
export const Quiz = z.object({ id: z.string(), promptVersion: z.string(), model: z.string(), questions: z.array(Question),
  /** Début de l'écriture : un passage mis à jour ensuite n'y est pas interrogé. */
  at: z.string().optional() });
export type Quiz = z.infer<typeof Quiz>;

/** Passages que le quiz peut interroger : prouvés, et dont aucune preuve n'a été contestée depuis. */
export const quizPassages = (course: Course, d: Dossier) =>
  allPassages(course).filter((p) => (p.claimIds.length > 0 || p.quote) && !p.doubt && !isUnsafe(p, d));

/** Passages mis à jour depuis l'écriture d'un quiz ou d'une vidéo, qui ne les connaît donc pas. */
export const updatedSince = (course: Course, d: Dossier, at: string | undefined) =>
  quizPassages(course, d).filter((p) => p.at && p.at > (at ?? "")).length;

/** Une preuve de la question n'est plus sûre. */
export const isExpired = (q: Question, d: Dossier) => q.support.some((s) => isUnsafe(s, d));

export interface PastQuestion {
  question: string;
  /** « Trouve le problème » ne dit rien sans le texte à examiner : le modèle reprendrait la même situation. */
  material: string | null;
  correct: boolean;
}

const fullText = (p: Passage) => (p.before ? `Avant : ${p.before} Après : ${p.text}` : p.text);

export function buildQuizInput(course: Course, d: Dossier, past: PastQuestion[] = []): string {
  const claims = new Map(d.claims.map((c) => [c.id, c]));
  const excluded = excludedClaims(d);
  // Un extrait sur plusieurs lignes ne doit pas pouvoir imiter un titre de section.
  const line = (s: string) => s.replace(/\s+/g, " ");
  return [
    "## Compétence",
    `${line(d.skill.title)} (niveau ${d.skill.level})`,
    "## Profil",
    `Niveau : ${d.profile.level} · Outils : ${d.profile.tools.join(", ") || "non précisés"} · Objectif : ${d.profile.goal ?? "non précisé"}`,
    "## Passages du cours",
    ...quizPassages(course, d).map((p, i) => {
      const cited = p.claimIds.flatMap((id) => claims.get(id) ?? []);
      const quotes = [...cited.map((c) => c.quote), ...(p.quote ? [p.quote.text] : [])];
      return `P${i + 1}${cited.some((c) => c.status === "to_test") ? " [à tester]" : ""} ${line(fullText(p))}\n`
        + quotes.map((q) => `   Citation : « ${line(q)} »`).join("\n");
    }),
    "## Points interdits",
    ...(excluded.length > 0 ? excluded.map((c) => `- ${line(c.text)}`) : ["aucun"]),
    "## Questions déjà posées",
    ...(past.length > 0 ? past.map((q) => `- ${q.correct ? "" : "(ratée) "}${line(q.question)}${q.material ? ` Texte à examiner : « ${line(q.material)} »` : ""}`) : ["aucune"]),
  ].join("\n");
}

const words = (s: string) =>
  new Set(normalizeForQuote(s).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/\d+|\p{L}{3,}/gu) ?? []);

/** Part des mots de `claim` présents dans `text`. */
function coverage(claim: string, text: Set<string>): number {
  const w = [...words(claim)];
  return w.length === 0 ? 0 : w.filter((x) => text.has(x)).length / w.length;
}

/** Un texte qui reprend un point interdit, et qui en est plus proche que de toute affirmation sûre. */
export function echoesExcluded(text: string, d: Dossier): boolean {
  const w = words(text);
  const nearest = Math.max(0, ...excludedClaims(d).map((c) => coverage(c.text, w)));
  return nearest >= ECHO && nearest > Math.max(0, ...d.claims.filter(isUsable).map((c) => coverage(c.text, w)));
}

export interface CheckedQuiz {
  questions: Question[];
  rejected: { question: string; reason: string }[];
  /** Raison de refuser le quiz entier, ou null. */
  refusal: string | null;
}

/** Contrôle en code, gratuit : preuves, clé unique, chiffres, indices de forme, points interdits. */
export function checkQuiz(draft: QuizDraft, course: Course, d: Dossier, newId: () => string): CheckedQuiz {
  const passages = new Map(quizPassages(course, d).map((p, i) => [`P${i + 1}`, p]));
  const claims = new Map(d.claims.map((c) => [c.id, c]));
  const rejected: CheckedQuiz["rejected"] = [];

  const fault = (q: Question): string | null => {
    const stem = `${q.question} ${q.material ?? ""}`;
    const answers = q.kind === "choice" ? q.options : q.kind === "order" ? q.steps : [];
    if (new Set(answers.map((a) => normalizeForQuote(a.text).toLowerCase())).size < answers.length) return "deux réponses identiques";
    let truths: string[] = q.kind === "short" ? [q.expected, ...q.criteria] : answers.flatMap((a) => [a.text, a.why]);
    if (q.kind === "choice") {
      const right = q.options.filter((o) => o.correct);
      if (right.length !== 1) return "pas exactement une bonne réponse";
      if (right[0]!.text.length > MAX_LENGTH_RATIO * Math.max(...q.options.filter((o) => !o.correct).map((o) => o.text.length))) {
        return "bonne réponse trahie par sa longueur";
      }
      truths = [right[0]!.text, right[0]!.why];
    }
    const known = new Set([stem, ...q.support.flatMap((s) => [
      s.text, s.quote?.text ?? "", ...s.claimIds.flatMap((id) => { const c = claims.get(id); return c ? [c.text, c.quote] : []; }),
    ])].flatMap(numbersIn).flat());
    const asserted = [q.explanation, ...truths];
    if (!asserted.flatMap(numbersIn).every((readings) => readings.some((n) => known.has(n)))) return "chiffre absent des preuves";
    const said = q.kind === "short"
      ? [q.expected, `${stem} ${q.expected}`, ...q.criteria]
      : answers.flatMap((a) => [`${stem} ${a.text}`, a.why]);
    if ([stem, q.explanation, ...said].some((t) => echoesExcluded(t, d))) return "point interdit";
    return null;
  };
  const keep = <T extends { refs: string[]; question: string }>(draftQuestion: T, build: (q: Omit<T, "refs"> & Pick<Question, "id" | "support">) => Question): Question[] => {
    const { refs, ...rest } = draftQuestion;
    const support = [...new Set(refs.map((r) => r.trim().toUpperCase()))].flatMap((r) => {
      const p = passages.get(r);
      return p ? [{ text: fullText(p), claimIds: p.claimIds, quote: p.quote }] : [];
    });
    const q = build({ ...rest, id: newId(), support });
    const reason = support.length === 0 ? "aucun passage du cours" : fault(q);
    if (reason) rejected.push({ question: rest.question, reason });
    return reason ? [] : [q];
  };

  const questions = [
    ...draft.choices.flatMap((c) => keep(c, (q) => ({ ...q, kind: "choice" }))),
    ...draft.orders.flatMap((o) => keep(o, (q) => ({ ...q, kind: "order" }))),
    ...draft.shorts.flatMap((s) => keep(s, (q) => ({ ...q, kind: "short" }))),
  ];
  const total = questions.length + rejected.length;
  const refusal = rejected.length > total * MAX_REJECTED
    ? `Quiz refusé : ${rejected.length} questions sur ${total} ne passent pas le contrôle.`
    : questions.length < MIN_QUESTIONS ? `Quiz refusé : seulement ${questions.length} questions fiables, il en faut ${MIN_QUESTIONS}.` : null;
  return {
    // Une config ou un prompt à examiner garde ses espaces d'origine.
    questions: questions.map((q) => ({ ...frenchSpaces(q), example: frenchSpaces(q.example), material: q.material })),
    rejected, refusal,
  };
}

/** Ordre d'affichage des réponses : mélangé, mais stable pour une même question. Jamais l'ordre d'origine. */
export function displayOrder(q: Question): number[] {
  const n = q.kind === "choice" ? q.options.length : q.kind === "order" ? q.steps.length : 0;
  let seed = [...q.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((seed / 2 ** 32) * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  // Une remise en ordre déjà résolue ne demanderait rien.
  if (q.kind === "order" && order.every((v, i) => v === i)) order.reverse();
  return order;
}

/** Réponse donnée : rang d'origine de l'option choisie, rangs d'origine des étapes dans l'ordre proposé, ou texte écrit. */
export type Answer = number | number[] | string;
export type Answers = Record<string, Answer>;

/** Correction en code. Une réponse écrite ne se juge pas ici : voir `grade.ts`. */
export function isCorrect(q: Question, answer: Answer | undefined): boolean {
  if (q.kind === "short") return false;
  if (q.kind === "choice") return typeof answer === "number" && q.options[answer]?.correct === true;
  return Array.isArray(answer) && answer.length === q.steps.length && answer.every((v, i) => v === i);
}
