import { Course } from "../lesson/course";
import { loadDossier, type Dossier } from "../lesson/dossier";
import type { LessonsDeps } from "../lesson/lessons";
import { addReviewCard, markQuizPassed, markStarted } from "../mastery/repo";
import type { HandlerResult } from "../queue/task-queue";
import { resolveRoute } from "../settings/agent-settings";
import { QUIZ_PROMPT_VERSION, QUIZ_SYSTEM_PROMPT } from "./prompt";
import {
  buildQuizInput, checkQuiz, isCorrect, isExpired, MIN_QUESTIONS, PASS_SCORE, Quiz, QuizDraft, quizPassages,
  type Answer, type Answers, type PastQuestion, type Question,
} from "./quiz";

export interface QuizResult {
  score: number;
  passed: boolean;
  answers: Answers;
}

export interface QuizState {
  quizId: string | null;
  /** Questions dont les preuves sont encore sûres ; toutes celles d'un quiz déjà corrigé. */
  questions: Question[];
  /** Trop de questions ont perdu leur preuve : il faut un autre quiz. */
  expired: boolean;
  /** Résultat, une fois le quiz passé. */
  result: QuizResult | null;
  /** Titre et site de chaque source, pour la correction. */
  sources: Record<string, string>;
  pending: boolean;
  notice: string | null;
}

/** Ce que l'écran du quiz voit. */
export interface Quizzes {
  /** Null tant que la compétence n'a pas de cours. */
  load(skillId: string): Promise<QuizState | null>;
  /** Met un quiz en file ; sans effet s'il y est déjà. */
  request(skillId: string): Promise<void>;
  /** La personne ouvre le quiz : la compétence est commencée. */
  start(skillId: string): Promise<void>;
  /** Corrige, enregistre la tentative, crée les cartes de révision et valide l'étape si le seuil est atteint. */
  submit(skillId: string, quizId: string, answers: Answers): Promise<void>;
  /** Réponses en cours, gardées quand on change d'écran. */
  draft(quizId: string): Answers;
  subscribe(listener: () => void): () => void;
}

interface Payload {
  lessonId: string;
  quizId: string;
}

/** Une ligne de quiz_attempt.answers. */
interface AttemptAnswer extends PastQuestion {
  id: string;
  answer: Answer | null;
}

interface Lesson {
  id: string;
  skillId: string;
  course: Course;
  quiz: Quiz | null;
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
export function createQuizzes(deps: LessonsDeps): Quizzes {
  const { db } = deps;
  const failures = new Map<string, string>();
  const busy = new Set<string>();
  const drafts = new Map<string, Answers>();

  /** Un double clic ne doit ni payer deux quiz, ni corriger deux fois. */
  const once = async (key: string, action: () => Promise<void>) => {
    if (busy.has(key)) return;
    busy.add(key);
    await action().finally(() => busy.delete(key));
  };

  const latestLesson = async (skillId: string): Promise<Lesson | null> => {
    const [row] = await db.all<{ id: string; course: string; quiz: string | null }>(
      "SELECT id, course, quiz FROM lesson WHERE skill_id = ? AND course IS NOT NULL ORDER BY version DESC LIMIT 1", [skillId]);
    const course = parse<Course>(Course, row?.course ?? null);
    return row && course ? { id: row.id, skillId, course, quiz: parse<Quiz>(Quiz, row.quiz) } : null;
  };
  const attemptOf = async (quizId: string) =>
    (await db.all<{ answers: string; score: number }>("SELECT answers, score FROM quiz_attempt WHERE id = ?", [quizId]))[0];
  const isPending = async (lessonId: string) =>
    (await db.all<{ payload: string }>("SELECT payload FROM task_queue WHERE kind = 'quiz' AND status IN ('queued','running','paused')", []))
      .some((t) => (JSON.parse(t.payload) as Payload).lessonId === lessonId);
  const pastQuestions = async (skillId: string): Promise<PastQuestion[]> =>
    (await db.all<{ answers: string }>(
      "SELECT a.answers FROM quiz_attempt a JOIN lesson l ON l.id = a.lesson_id WHERE l.skill_id = ? ORDER BY a.at DESC LIMIT 5", [skillId]))
      .flatMap((a) => JSON.parse(a.answers) as AttemptAnswer[]);
  const live = (quiz: Quiz, d: Dossier) => quiz.questions.filter((q) => !isExpired(q, d));

  const write = async ({ lessonId, quizId }: Payload): Promise<HandlerResult> => {
    const [row] = await db.all<{ skillId: string }>("SELECT skill_id AS skillId FROM lesson WHERE id = ?", [lessonId]);
    const lesson = row ? await latestLesson(row.skillId) : null;
    // Cours retiré ou réécrit entre-temps, ou tâche rejouée après une coupure : rien à payer.
    if (!lesson || lesson.id !== lessonId || lesson.quiz?.id === quizId) return { status: "done" };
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
    const quiz: Quiz = { id: quizId, promptVersion: QUIZ_PROMPT_VERSION, model: res.usage.model ?? route.model, questions };
    await db.run("UPDATE lesson SET quiz = ? WHERE id = ?", [JSON.stringify(quiz), lessonId]);
    failures.delete(lessonId);
    return { status: "done" };
  };

  deps.queue.on("quiz", async (payload): Promise<HandlerResult> => {
    const task = payload as Payload;
    const result = await write(task).catch((e: unknown): HandlerResult => ({ status: "failed", message: String(e) }));
    if (result.status === "failed") failures.set(task.lessonId, result.message);
    return result;
  });

  return {
    subscribe: deps.subscribe,
    load: async (skillId) => {
      const lesson = await latestLesson(skillId);
      const dossier = lesson && (await loadDossier(db, skillId));
      if (!lesson || !dossier) return null;
      const attempt = lesson.quiz && (await attemptOf(lesson.quiz.id));
      const answers = attempt ? (JSON.parse(attempt.answers) as AttemptAnswer[]) : [];
      const asked = new Set(answers.map((a) => a.id));
      const questions = !lesson.quiz ? [] : attempt ? lesson.quiz.questions.filter((q) => asked.has(q.id)) : live(lesson.quiz, dossier);
      const pending = await isPending(lesson.id);
      return {
        quizId: lesson.quiz?.id ?? null, questions, pending,
        expired: lesson.quiz !== null && !attempt && questions.length < MIN_QUESTIONS,
        result: attempt
          ? {
            score: attempt.score, passed: attempt.score >= PASS_SCORE,
            answers: Object.fromEntries(answers.flatMap((a) => (a.answer === null ? [] : [[a.id, a.answer]]))),
          }
          : null,
        sources: Object.fromEntries(dossier.items.map((i) => [i.id, [i.title, i.domain].filter(Boolean).join(" · ")])),
        notice: pending ? deps.paused() : (failures.get(lesson.id) ?? null),
      };
    },
    request: (skillId) => once(`demande ${skillId}`, async () => {
      const lesson = await latestLesson(skillId);
      if (!lesson || (await isPending(lesson.id))) return;
      failures.delete(lesson.id);
      await deps.queue.enqueue("quiz", { lessonId: lesson.id, quizId: deps.newId() } satisfies Payload);
      void deps.kick();
    }),
    start: (skillId) => markStarted(db, skillId),
    submit: (skillId, quizId, answers) => once(`correction ${quizId}`, async () => {
      const lesson = await latestLesson(skillId);
      const dossier = await loadDossier(db, skillId);
      if (!lesson?.quiz || lesson.quiz.id !== quizId || !dossier) throw new Error("ce quiz a été remplacé.");
      if (await attemptOf(quizId)) return;
      const questions = live(lesson.quiz, dossier);
      if (questions.length < MIN_QUESTIONS) throw new Error("les sources de ce quiz ne sont plus sûres.");
      const graded = questions.map((q) => ({ q, correct: isCorrect(q, answers[q.id]) }));
      const score = graded.filter((g) => g.correct).length / graded.length;

      // Pas de transaction à travers tauri-plugin-sql : la tentative s'écrit en dernier, et tout ce qui précède peut être rejoué.
      for (const { q, correct } of graded) {
        const question = JSON.stringify(q);
        const known = await db.all("SELECT 1 FROM review_card WHERE skill_id = ? AND question = ?", [skillId, question]);
        if (known.length === 0) await addReviewCard(db, { skillId, question, grade: correct ? "good" : "again" });
      }
      if (score >= PASS_SCORE) await markQuizPassed(db, skillId);
      const saved: AttemptAnswer[] = graded.map(({ q, correct }) => ({ id: q.id, question: q.question, correct, answer: answers[q.id] ?? null }));
      await db.run("INSERT INTO quiz_attempt (id, lesson_id, answers, score, at) VALUES (?,?,?,?,?)",
        [quizId, lesson.id, JSON.stringify(saved), score, new Date().toISOString()]);
      drafts.delete(quizId);
    }),
    draft: (quizId) => {
      if (!drafts.has(quizId)) drafts.set(quizId, {});
      return drafts.get(quizId)!;
    },
  };
}
