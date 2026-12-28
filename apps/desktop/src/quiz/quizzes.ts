import type { Keep } from "../db/keep";
import { Course } from "../lesson/course";
import { loadDossier, type Dossier } from "../lesson/dossier";
import type { LessonsDeps } from "../lesson/lessons";
import { assess, pickDiagnostic, readDiagnostic } from "./diagnostic";
import { buildGradeInput, GradeDraft, toGrades, toNotes, type Grade, type ToExplain, type ToGrade } from "./grade";
import { addReviewCard, markQuizPassed, markStarted, passedSteps } from "../mastery/repo";
import { schedule } from "../mastery/schedule";
import type { HandlerResult } from "../queue/task-queue";
import { resolveRoute } from "../settings/agent-settings";
import { GRADE_PROMPT_VERSION, GRADE_SYSTEM_PROMPT, QUIZ_PROMPT_VERSION, QUIZ_SYSTEM_PROMPT } from "./prompt";
import {
  buildQuizInput, checkQuiz, isCorrect, isExpired, MIN_QUESTIONS, PASS_SCORE, Quiz, QuizDraft, quizPassages, updatedSince,
  type Answer, type Answers, type PastQuestion, type Question,
} from "./quiz";

export interface QuizResult {
  score: number;
  passed: boolean;
  answers: Answers;
  /** Notes du Correcteur, par question à réponse écrite. */
  grades: Record<string, Grade>;
  /** Raisonnements écrits, et ce que le Correcteur en dit pour les réponses fausses. */
  reasons: Reasons;
  notes: Record<string, string>;
  /** Notes contestées et déjà revues. */
  contests: Record<string, Contest>;
}

/** Ce que la personne s'est dit, par question à choix ou d'ordre. */
export type Reasons = Record<string, string>;

export interface Contest {
  argument: string;
  /** La réponse compte maintenant juste. */
  accepted: boolean;
}

export interface QuizState {
  quizId: string | null;
  /** Questions dont les preuves sont encore sûres ; toutes celles d'un quiz déjà corrigé. */
  questions: Question[];
  /** Trop de questions ont perdu leur preuve : il faut un autre quiz. */
  expired: boolean;
  /** Passages du cours mis à jour depuis ce quiz. */
  updated: number;
  /** Résultat, une fois le quiz passé. */
  result: QuizResult | null;
  /** Cours reçu d'une compétence fusionnée : aucun quiz avant sa mise à jour, il ne couvre pas la compétence élargie. */
  stale: boolean;
  /** Le projet pratique est déjà validé. */
  projectDone: boolean;
  /** Titre et site de chaque source, pour la correction. */
  sources: Record<string, string>;
  pending: boolean;
  /** Réponses envoyées, correction pas encore rendue : elles ne changent plus. */
  grading: boolean;
  /** Question dont la note contestée attend le Correcteur. */
  contesting: string | null;
  notice: string | null;
  /** Questions proposées pour se situer avant de lire ; vide quand ce n'est pas le moment. */
  diagnostic: Question[];
  /** Résultat du diagnostic fait sur ce cours. */
  diagnosed: { correct: number; total: number; known: string[] } | null;
  /** Le diagnostic peut être proposé, même si les questions restent à préparer. */
  canDiagnose: boolean;
}

/** Ce que l'écran du quiz voit. */
export interface Quizzes {
  /** Null tant que la compétence n'a pas de cours. */
  load(skillId: string): Promise<QuizState | null>;
  /** Met un quiz en file ; sans effet s'il y est déjà. */
  request(skillId: string): Promise<void>;
  /** La personne ouvre le quiz : la compétence est commencée. */
  start(skillId: string): Promise<void>;
  /**
   * Avec des réponses écrites, met d'abord la correction en file.
   * Corrige, enregistre la tentative, crée les cartes de révision et valide l'étape si le seuil est atteint. */
  submit(skillId: string, quizId: string, answers: Answers, reasons?: Reasons): Promise<void>;
  /** Fait relire une réponse écrite comptée fausse : un appel, une seule fois par question. */
  contest(skillId: string, questionId: string, argument: string): Promise<void>;
  /** Enregistre le diagnostic : la compétence est commencée, jamais acquise. Sans appel à Claude. */
  diagnose(skillId: string, quizId: string, answers: Answers): Promise<void>;
  /** Réponses en cours, gardées quand on change d'écran. */
  draft(quizId: string): Answers;
  reasons(quizId: string): Reasons;
  /** À appeler après chaque changement de `draft` ou `reasons` : la saisie survit à la fermeture. */
  keep(quizId: string): void;
  subscribe(listener: () => void): () => void;
}

interface Payload {
  lessonId: string;
  quizId: string;
}

/** Saisie en cours d'un quiz. */
interface Typed {
  answers: Answers;
  reasons?: Reasons;
}
const draftKey = (quizId: string) => `quiz.${quizId}`;

/** Une ligne de quiz_attempt.answers. */
interface AttemptAnswer extends PastQuestion {
  id: string;
  answer: Answer | null;
  grade?: Grade;
  reasoning?: string;
  note?: string;
  contest?: Contest;
}

/** Tâche « grade » : les réponses y restent jusqu'à la correction, et après un échec. */
interface GradePayload extends Payload {
  questionIds: string[];
  answers: Answers;
  reasons?: Reasons;
}

/** Autre forme de la tâche « grade » : relire une note contestée. */
interface ContestPayload extends Payload {
  contest: { questionId: string; argument: string };
}

/** Raisonnements à faire expliquer : seulement ceux des réponses fausses, pour ne rien payer d'autre. */
const toExplain = (questions: Question[], answers: Answers, reasons: Reasons): ToExplain[] => questions.flatMap((q) => {
  const answer = answers[q.id];
  const reasoning = reasons[q.id]?.trim();
  return q.kind !== "short" && reasoning && (typeof answer === "number" || Array.isArray(answer)) && !isCorrect(q, answer)
    ? [{ question: q, answer, reasoning }] : [];
});

const written = (questions: Question[], answers: Answers): ToGrade[] => questions.flatMap((q) => {
  const a = answers[q.id];
  return q.kind === "short" && typeof a === "string" && a.trim() ? [{ question: q, answer: a.trim() }] : [];
});

interface Lesson {
  id: string;
  skillId: string;
  course: Course;
  quiz: Quiz | null;
  /** Leçon reçue d'une compétence fusionnée : son résultat ne valide pas la compétence élargie. */
  stale: boolean;
}

const parse = <T,>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, json: string | null): T | null => {
  try {
    const r = schema.safeParse(JSON.parse(json ?? "null"));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
};

/** Branche la tâche « quiz » sur la file et rend l'accès de l'écran aux quiz. */
export function createQuizzes(deps: LessonsDeps & { keep: Keep }): Quizzes {
  const { db } = deps;
  const failures = new Map<string, string>();
  const busy = new Set<string>();
  const drafts = new Map<string, Answers>();
  const reasonDrafts = new Map<string, Reasons>();
  /** Quiz ouverts : leurs questions sont à l'écran, plus question de diagnostic. */
  const opened = new Set<string>();

  /** Un double clic ne doit ni payer deux quiz, ni corriger deux fois. */
  const once = async (key: string, action: () => Promise<void>) => {
    if (busy.has(key)) return;
    busy.add(key);
    await action().finally(() => busy.delete(key));
  };

  const latestLesson = async (skillId: string): Promise<Lesson | null> => {
    const [row] = await db.all<{ id: string; course: string; quiz: string | null; stale: number }>(
      "SELECT id, course, quiz, stale FROM lesson WHERE skill_id = ? AND course IS NOT NULL ORDER BY version DESC LIMIT 1", [skillId]);
    const course = parse<Course>(Course, row?.course ?? null);
    return row && course ? { id: row.id, skillId, course, quiz: parse<Quiz>(Quiz, row.quiz), stale: row.stale === 1 } : null;
  };
  const attemptOf = async (quizId: string) =>
    (await db.all<{ answers: string; score: number }>("SELECT answers, score FROM quiz_attempt WHERE id = ?", [quizId]))[0];
  const isPending = async (lessonId: string, kind: "quiz" | "grade" = "quiz") =>
    (await db.all<{ payload: string }>("SELECT payload FROM task_queue WHERE kind = ? AND status IN ('queued','running','paused')", [kind]))
      .some((t) => (JSON.parse(t.payload) as Payload).lessonId === lessonId);
  const contesting = async (lessonId: string) =>
    (await db.all<{ payload: string }>("SELECT payload FROM task_queue WHERE kind = 'grade' AND status IN ('queued','running','paused')", []))
      .map((t) => JSON.parse(t.payload) as ContestPayload)
      .find((t) => t.lessonId === lessonId && t.contest)?.contest.questionId ?? null;
  /** Dernières réponses envoyées pour ce quiz, pour les rendre après un échec ou une relance de l'app. */
  const sent = async (quizId: string) => {
    const [row] = await db.all<{ payload: string }>(
      "SELECT payload FROM task_queue WHERE kind = 'grade' AND json_extract(payload, '$.quizId') = ? AND json_extract(payload, '$.answers') IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 1", [quizId]);
    return row ? (JSON.parse(row.payload) as GradePayload) : null;
  };
  const pastQuestions = async (skillId: string): Promise<PastQuestion[]> => [
    ...((await readDiagnostic(db, skillId))?.asked ?? []),
    ...(await db.all<{ answers: string }>(
      "SELECT a.answers FROM quiz_attempt a JOIN lesson l ON l.id = a.lesson_id WHERE l.skill_id = ? ORDER BY a.at DESC LIMIT 5", [skillId]))
      .flatMap((a) => JSON.parse(a.answers) as AttemptAnswer[]),
  ];
  /** Encore à poser au quiz noté : preuves sûres, et pas déjà vues au diagnostic. */
  const live = async (skillId: string, quiz: Quiz, d: Dossier) => {
    const seen = new Set((await readDiagnostic(db, skillId))?.asked.map((a) => a.id));
    return quiz.questions.filter((q) => !isExpired(q, d) && !seen.has(q.id));
  };
  /** Avant le premier quiz seulement, et une fois par cours. */
  const canDiagnose = async (lesson: Lesson) =>
    !lesson.stale && !(await passedSteps(db, lesson.skillId)).quiz && (await readDiagnostic(db, lesson.skillId))?.lessonId !== lesson.id
    && (await db.all("SELECT 1 FROM quiz_attempt a JOIN lesson l ON l.id = a.lesson_id WHERE l.skill_id = ?", [lesson.skillId])).length === 0;
  const offered = async (lesson: Lesson, quizId: string, d: Dossier) => {
    const quiz = lesson.quiz;
    // Un quiz déjà entamé ne perd pas ses questions.
    if (!quiz || quiz.id !== quizId || opened.has(quizId) || Object.keys(drafts.get(quizId) ?? {}).length > 0 || (await sent(quizId))) return [];
    return (await canDiagnose(lesson)) ? pickDiagnostic(await live(lesson.skillId, quiz, d), lesson.course) : [];
  };

  /**
   * Étape validée et cartes de révision, tirées de la tentative enregistrée.
   * Pas de transaction à travers tauri-plugin-sql : cette étape peut être rejouée, une carte déjà là est gardée.
   */
  const settle = async (lesson: Lesson, saved: AttemptAnswer[], score: number) => {
    if (score >= PASS_SCORE) await markQuizPassed(db, lesson.skillId);
    for (const a of saved) {
      const q = lesson.quiz?.questions.find((x) => x.id === a.id);
      if (q && !(await hasCard(lesson.skillId, q))) {
        await addReviewCard(db, { skillId: lesson.skillId, question: JSON.stringify(q), grade: a.correct ? "good" : "again" });
      }
    }
  };
  const hasCard = async (skillId: string, q: Question) =>
    (await db.all("SELECT 1 FROM review_card WHERE skill_id = ? AND question = ?", [skillId, JSON.stringify(q)])).length > 0;

  const record = (
    lesson: Lesson, questions: Question[], answers: Answers, grades: Record<string, Grade>,
    reasons: Reasons = {}, notes: Record<string, string> = {},
  ) => {
    const quizId = lesson.quiz!.id;
    return once(`correction ${quizId}`, async () => {
      const saved = questions.map((q): AttemptAnswer => ({
        id: q.id, question: q.question, material: q.material, answer: answers[q.id] ?? null,
        correct: q.kind === "short" ? grades[q.id]?.correct === true : isCorrect(q, answers[q.id]),
        ...(grades[q.id] && { grade: grades[q.id] }),
        ...(reasons[q.id]?.trim() && { reasoning: reasons[q.id]!.trim() }),
        ...(notes[q.id] && { note: notes[q.id] }),
      }));
      const score = saved.filter((a) => a.correct).length / saved.length;
      await db.run("INSERT INTO quiz_attempt (id, lesson_id, answers, score, at) VALUES (?,?,?,?,?)",
        [quizId, lesson.id, JSON.stringify(saved), score, new Date().toISOString()]);
      await settle(lesson, saved, score);
      drafts.delete(quizId);
      reasonDrafts.delete(quizId);
      deps.keep.remove(draftKey(quizId));
    });
  };

  /** Relecture d'une note contestée. */
  const recheck = async ({ lessonId, quizId, contest }: ContestPayload): Promise<HandlerResult> => {
    const [row] = await db.all<{ skillId: string }>("SELECT skill_id AS skillId FROM lesson WHERE id = ?", [lessonId]);
    const lesson = row ? await latestLesson(row.skillId) : null;
    const attempt = await attemptOf(quizId);
    if (!lesson || lesson.stale || lesson.id !== lessonId || lesson.quiz?.id !== quizId || !attempt) return { status: "done" };
    const saved = JSON.parse(attempt.answers) as AttemptAnswer[];
    const entry = saved.find((a) => a.id === contest.questionId);
    const question = lesson.quiz.questions.find((q) => q.id === contest.questionId);
    // Déjà revue : une tâche rejouée ne paie pas deux fois.
    if (!entry?.grade || entry.contest || question?.kind !== "short" || typeof entry.answer !== "string") return { status: "done" };
    const giveUp = (message: string): HandlerResult => {
      failures.set(lessonId, message);
      return { status: "done" };
    };
    const route = resolveRoute(deps.settings(), "grader");
    if (!route.enabled) return giveUp("Le Correcteur est désactivé dans les réglages.");
    const items: ToGrade[] = [{ question, answer: entry.answer, contest: { previous: entry.grade, argument: contest.argument } }];
    const res = await deps.provider.call({
      agent: "grader", promptVersion: GRADE_PROMPT_VERSION, route, systemPrompt: GRADE_SYSTEM_PROMPT,
      input: buildGradeInput(items), schema: GradeDraft,
    });
    if (!res.ok) {
      if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
      return res.error === "cli_error" ? { status: "failed", message: res.message } : giveUp(res.message);
    }
    const next = toGrades(res.value, items)?.[question.id];
    if (!next) return giveUp("Relecture incomplète : conteste à nouveau.");
    entry.grade = next;
    entry.correct = next.correct;
    entry.contest = { argument: contest.argument, accepted: next.correct };
    const score = saved.filter((a) => a.correct).length / saved.length;
    if (next.correct) {
      if (score >= PASS_SCORE) await markQuizPassed(db, lesson.skillId);
      await forgive(lesson.skillId, question);
    }
    // En dernier : c'est ce qui marque la contestation comme traitée.
    await db.run("UPDATE quiz_attempt SET answers = ?, score = ? WHERE id = ?", [JSON.stringify(saved), score, quizId]);
    failures.delete(lessonId);
    return { status: "done" };
  };

  /** La carte née d'une note annulée repart comme une bonne réponse, sauf si elle a déjà été révisée. */
  const forgive = async (skillId: string, q: Question) => {
    const failed = schedule(null, "again", new Date());
    const good = schedule(null, "good", new Date());
    await db.run(
      "UPDATE review_card SET stability = ?, difficulty = ?, due_at = ? WHERE skill_id = ? AND question = ? AND lapses = 0 AND stability = ?",
      [good.stability, good.difficulty, good.dueAt, skillId, JSON.stringify(q), failed.stability]);
  };

  /** Réponses écrites et raisonnements : un seul appel pour le quiz. */
  const grade = async ({ lessonId, quizId, questionIds, answers, reasons = {} }: GradePayload): Promise<HandlerResult> => {
    const [row] = await db.all<{ skillId: string }>("SELECT skill_id AS skillId FROM lesson WHERE id = ?", [lessonId]);
    const lesson = row ? await latestLesson(row.skillId) : null;
    // Cours remplacé entre-temps, ou tâche rejouée après l'enregistrement : rien à payer.
    if (!lesson || lesson.stale || lesson.id !== lessonId || lesson.quiz?.id !== quizId || (await attemptOf(quizId))) return { status: "done" };
    const giveUp = (message: string): HandlerResult => {
      failures.set(lessonId, message);
      return { status: "done" };
    };
    // Les questions posées à l'envoi, même si une source a bougé depuis.
    const questions = lesson.quiz.questions.filter((q) => questionIds.includes(q.id));
    const items = written(questions, answers);
    const explain = toExplain(questions, answers, reasons);
    /** Sans réponse écrite à noter, le résultat ne dépend pas du Correcteur : il ne le retient pas. */
    const withoutNotes = async (): Promise<HandlerResult> => {
      await record(lesson, questions, answers, {}, reasons);
      return { status: "done" };
    };
    const route = resolveRoute(deps.settings(), "grader");
    if (!route.enabled) return items.length === 0 ? withoutNotes() : giveUp("Le Correcteur est désactivé dans les réglages.");
    const res = await deps.provider.call({
      agent: "grader", promptVersion: GRADE_PROMPT_VERSION, route, systemPrompt: GRADE_SYSTEM_PROMPT,
      input: buildGradeInput(items, explain), schema: GradeDraft,
    });
    if (!res.ok) {
      // Limite d'abonnement et panne comprises : sans réponse écrite, le score est déjà connu.
      if (items.length === 0) return withoutNotes();
      if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
      return res.error === "cli_error" ? { status: "failed", message: res.message } : giveUp(res.message);
    }
    const grades = toGrades(res.value, items);
    if (!grades) return giveUp("Correction incomplète : renvoie tes réponses.");
    await record(lesson, questions, answers, grades, reasons, toNotes(res.value, explain));
    failures.delete(lessonId);
    return { status: "done" };
  };

  const write = async ({ lessonId, quizId }: Payload): Promise<HandlerResult> => {
    const at = new Date().toISOString();
    const [row] = await db.all<{ skillId: string }>("SELECT skill_id AS skillId FROM lesson WHERE id = ?", [lessonId]);
    const lesson = row ? await latestLesson(row.skillId) : null;
    // Cours retiré, réécrit ou reçu d'une fusion entre-temps, ou tâche rejouée après une coupure : rien à payer.
    if (!lesson || lesson.stale || lesson.id !== lessonId || lesson.quiz?.id === quizId) return { status: "done" };
    /** Échec définitif : relancer donnerait le même résultat et coûterait un appel. */
    const giveUp = (message: string): HandlerResult => {
      failures.set(lessonId, message);
      return { status: "done" };
    };
    const dossier = (await loadDossier(db, lesson.skillId))!;
    if (quizPassages(lesson.course, dossier).length === 0) return giveUp("Aucun passage sûr à interroger dans ce cours : mets-le à jour.");
    const route = resolveRoute(deps.settings(), "author");
    if (!route.enabled) return giveUp("L'Auteur est désactivé dans les réglages.");

    const res = await deps.provider.call({
      agent: "author", promptVersion: QUIZ_PROMPT_VERSION, route, systemPrompt: QUIZ_SYSTEM_PROMPT,
      input: buildQuizInput(lesson.course, dossier, await pastQuestions(lesson.skillId)), schema: QuizDraft,
    });
    if (!res.ok) {
      if (res.error === "rate_limited") return { status: "rate_limited", resumeAt: res.resumeAt };
      return res.error === "cli_error" ? { status: "failed", message: res.message } : giveUp(res.message);
    }
    const { questions, refusal } = checkQuiz(res.value, lesson.course, dossier, deps.newId);
    if (refusal) return giveUp(refusal);
    // Le quiz remplacé emporte ses réponses en cours.
    if (lesson.quiz) deps.keep.remove(draftKey(lesson.quiz.id));
    const quiz: Quiz = { id: quizId, promptVersion: QUIZ_PROMPT_VERSION, model: res.usage.model ?? route.model, questions, at };
    await db.run("UPDATE lesson SET quiz = ? WHERE id = ?", [JSON.stringify(quiz), lessonId]);
    failures.delete(lessonId);
    return { status: "done" };
  };

  const handle = <P extends Payload>(kind: "quiz" | "grade", run: (task: P) => Promise<HandlerResult>) =>
    deps.queue.on(kind, async (payload): Promise<HandlerResult> => {
      const task = payload as P;
      const result = await run(task).catch((e: unknown): HandlerResult => ({ status: "failed", message: String(e) }));
      if (result.status === "failed") failures.set(task.lessonId, result.message);
      return result;
    });
  handle("quiz", write);
  handle("grade", (task: GradePayload | ContestPayload) => ("contest" in task ? recheck(task) : grade(task)));

  return {
    subscribe: deps.subscribe,
    diagnose: (skillId, quizId, answers) => once(`diagnostic ${skillId}`, async () => {
      const lesson = await latestLesson(skillId);
      const dossier = await loadDossier(db, skillId);
      const questions = lesson && dossier ? await offered(lesson, quizId, dossier) : [];
      if (!lesson || questions.length === 0) throw new Error("le diagnostic n'est plus disponible pour ce cours.");
      const result = { at: new Date().toISOString(), lessonId: lesson.id, ...assess(questions, lesson.course, answers) };
      await markStarted(db, skillId);
      await db.run("UPDATE mastery SET diagnostic = ? WHERE skill_id = ?", [JSON.stringify(result), skillId]);
      deps.changed();
    }),
    load: async (skillId) => {
      const lesson = await latestLesson(skillId);
      const dossier = lesson && (await loadDossier(db, skillId));
      if (!lesson || !dossier) return null;
      const attempt = lesson.quiz && (await attemptOf(lesson.quiz.id));
      const answers = attempt ? (JSON.parse(attempt.answers) as AttemptAnswer[]) : [];
      const asked = new Set(answers.map((a) => a.id));
      // App fermée pendant l'enregistrement : la dernière carte manque, on termine.
      const last = lesson.quiz?.questions.filter((q) => asked.has(q.id)).at(-1);
      if (attempt && last && !lesson.stale && !(await hasCard(skillId, last))) {
        await once(`correction ${lesson.quiz!.id}`, () => settle(lesson, answers, attempt.score));
      }
      const questions = !lesson.quiz ? [] : attempt ? lesson.quiz.questions.filter((q) => asked.has(q.id)) : await live(skillId, lesson.quiz, dossier);
      const pending = await isPending(lesson.id);
      const grading = !attempt && (await isPending(lesson.id, "grade"));
      if (lesson.quiz && !attempt && !Object.keys(drafts.get(lesson.quiz.id) ?? {}).length) {
        // La saisie gardée est la plus récente ; sinon les réponses envoyées à corriger.
        const saved = (await deps.keep.read<Typed>(draftKey(lesson.quiz.id))) ?? (await sent(lesson.quiz.id));
        if (saved) {
          drafts.set(lesson.quiz.id, { ...saved.answers });
          reasonDrafts.set(lesson.quiz.id, { ...saved.reasons });
        }
      }
      const diagnostic = lesson.quiz ? await offered(lesson, lesson.quiz.id, dossier) : [];
      const contested = attempt ? await contesting(lesson.id) : null;
      const done = await readDiagnostic(db, skillId);
      return {
        // Un cours dont plus rien n'est sûr est masqué : rien sur quoi se situer.
        diagnostic, canDiagnose: quizPassages(lesson.course, dossier).length > 0 && (await canDiagnose(lesson)),
        diagnosed: done?.lessonId === lesson.id
          ? { correct: done.asked.filter((a) => a.correct).length, total: done.asked.length, known: done.known }
          : null,
        quizId: lesson.quiz?.id ?? null, questions, pending, grading, contesting: contested, stale: lesson.stale, projectDone: (await passedSteps(db, skillId)).project,
        expired: lesson.quiz !== null && !attempt && questions.length < MIN_QUESTIONS,
        updated: lesson.quiz ? updatedSince(lesson.course, dossier, lesson.quiz.at) : 0,
        result: attempt
          ? {
            score: attempt.score, passed: attempt.score >= PASS_SCORE,
            answers: Object.fromEntries(answers.flatMap((a) => (a.answer === null ? [] : [[a.id, a.answer]]))),
            grades: Object.fromEntries(answers.flatMap((a) => (a.grade ? [[a.id, a.grade]] : []))),
            reasons: Object.fromEntries(answers.flatMap((a) => (a.reasoning ? [[a.id, a.reasoning]] : []))),
            notes: Object.fromEntries(answers.flatMap((a) => (a.note ? [[a.id, a.note]] : []))),
            contests: Object.fromEntries(answers.flatMap((a) => (a.contest ? [[a.id, a.contest]] : []))),
          }
          : null,
        sources: Object.fromEntries(dossier.items.map((i) => [i.id, [i.title, i.domain].filter(Boolean).join(" · ")])),
        notice: pending || grading || contested ? deps.paused() : (failures.get(lesson.id) ?? null),
      };
    },
    request: (skillId) => once(`demande ${skillId}`, async () => {
      const lesson = await latestLesson(skillId);
      // Un nouveau quiz remplacerait celui qu'on corrige.
      if (!lesson || lesson.stale || (await isPending(lesson.id)) || (await isPending(lesson.id, "grade"))) return;
      failures.delete(lesson.id);
      await deps.queue.enqueue("quiz", { lessonId: lesson.id, quizId: deps.newId() } satisfies Payload);
      void deps.kick();
    }),
    start: async (skillId) => {
      await markStarted(db, skillId);
      const quiz = (await latestLesson(skillId))?.quiz;
      if (quiz) opened.add(quiz.id);
      deps.changed();
    },
    contest: (skillId, questionId, argument) => once(`contestation ${questionId}`, async () => {
      const lesson = await latestLesson(skillId);
      const quizId = lesson?.quiz?.id;
      const attempt = quizId ? await attemptOf(quizId) : undefined;
      const entry = attempt && (JSON.parse(attempt.answers) as AttemptAnswer[]).find((a) => a.id === questionId);
      if (!lesson || lesson.stale || !quizId || !entry?.grade || entry.correct || entry.contest) throw new Error("cette note ne peut plus être contestée.");
      if (!argument.trim()) throw new Error("dis d'abord pourquoi ta réponse devrait compter.");
      if (await isPending(lesson.id, "grade")) throw new Error("une relecture est déjà en cours.");
      if (!resolveRoute(deps.settings(), "grader").enabled) throw new Error("le Correcteur est désactivé : réactive-le dans les réglages.");
      failures.delete(lesson.id);
      await deps.queue.enqueue("grade", { lessonId: lesson.id, quizId, contest: { questionId, argument: argument.trim() } } satisfies ContestPayload);
      void deps.kick();
    }),
    submit: (skillId, quizId, answers, reasons = {}) => once(`envoi ${quizId}`, async () => {
      const lesson = await latestLesson(skillId);
      const dossier = await loadDossier(db, skillId);
      if (!lesson?.quiz || lesson.quiz.id !== quizId || !dossier) throw new Error("ce quiz a été remplacé.");
      if (lesson.stale) throw new Error("la compétence a été fusionnée : mets d'abord son cours à jour.");
      const done = await attemptOf(quizId);
      if (done) return once(`correction ${quizId}`, () => settle(lesson, JSON.parse(done.answers) as AttemptAnswer[], done.score));
      if (await isPending(lesson.id, "grade")) return;
      const questions = await live(skillId, lesson.quiz, dossier);
      if (questions.length < MIN_QUESTIONS) throw new Error("les sources de ce quiz ne sont plus sûres.");
      const toRead = written(questions, answers).length;
      const enabled = resolveRoute(deps.settings(), "grader").enabled;
      if (toRead === 0 && (!enabled || toExplain(questions, answers, reasons).length === 0)) return record(lesson, questions, answers, {}, reasons);
      if (!enabled) throw new Error("le Correcteur est désactivé : réactive-le dans les réglages.");
      failures.delete(lesson.id);
      await deps.queue.enqueue("grade", { lessonId: lesson.id, quizId, questionIds: questions.map((q) => q.id), answers, reasons } satisfies GradePayload);
      void deps.kick();
    }),
    keep: (quizId) => deps.keep.write(draftKey(quizId), { answers: drafts.get(quizId) ?? {}, reasons: reasonDrafts.get(quizId) ?? {} } satisfies Typed),
    reasons: (quizId) => {
      if (!reasonDrafts.has(quizId)) reasonDrafts.set(quizId, {});
      return reasonDrafts.get(quizId)!;
    },
    draft: (quizId) => {
      if (!drafts.has(quizId)) drafts.set(quizId, {});
      return drafts.get(quizId)!;
    },
  };
}
