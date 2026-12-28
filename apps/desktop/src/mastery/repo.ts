import type { Db } from "../queue/task-queue";
import { schedule, type CardState, type Grade } from "./schedule";

export interface ReviewCard extends CardState {
  id: string;
  skillId: string;
  question: string;
}

const CARD = "SELECT id, skill_id AS skillId, question, stability, difficulty, due_at AS dueAt, lapses FROM review_card";

/** Crée la carte d'une question à partir de sa première réponse. */
export async function addReviewCard(
  db: Db, input: { skillId: string; question: string; grade: Grade }, now: Date = new Date(),
): Promise<ReviewCard> {
  const card: ReviewCard = { id: crypto.randomUUID(), skillId: input.skillId, question: input.question, ...schedule(null, input.grade, now) };
  await db.run(
    "INSERT INTO review_card (id, skill_id, question, stability, difficulty, due_at, lapses) VALUES (?,?,?,?,?,?,?)",
    [card.id, card.skillId, card.question, card.stability, card.difficulty, card.dueAt, card.lapses]);
  return card;
}

export async function reviewCard(db: Db, id: string, grade: Grade, now: Date = new Date()): Promise<ReviewCard> {
  const [card] = await db.all<ReviewCard>(`${CARD} WHERE id = ?`, [id]);
  if (!card) throw new Error(`Carte de révision introuvable : ${id}`);
  return applyReview(db, card, grade, now);
}

/** Replanifie à partir de l'état donné : rejouable avec une autre note sans compter deux révisions. */
export async function applyReview(db: Db, card: ReviewCard, grade: Grade, now: Date): Promise<ReviewCard> {
  const next: ReviewCard = { ...card, ...schedule(card, grade, now) };
  await db.run("UPDATE review_card SET stability = ?, difficulty = ?, due_at = ?, lapses = ? WHERE id = ?",
    [next.stability, next.difficulty, next.dueAt, next.lapses, card.id]);
  return next;
}

/** Cartes à réviser, la plus en retard d'abord. */
export function dueCards(db: Db, now: Date = new Date()): Promise<ReviewCard[]> {
  return db.all<ReviewCard>(`${CARD} WHERE due_at <= ? ORDER BY due_at`, [now.toISOString()]);
}

/** La première date de chaque étape est conservée ; une étape franchie implique une compétence commencée. */
async function mark(db: Db, skillId: string, column: "started_at" | "quiz_passed_at" | "project_validated_at", now: Date): Promise<void> {
  const at = now.toISOString();
  const columns = column === "started_at" ? [column] : ["started_at", column];
  await db.run(
    `INSERT INTO mastery (skill_id, ${columns.join(", ")}) VALUES (?${", ?".repeat(columns.length)})
     ON CONFLICT(skill_id) DO UPDATE SET ${columns.map((c) => `${c} = COALESCE(${c}, excluded.${c})`).join(", ")}`,
    [skillId, ...columns.map(() => at)]);
}

/** Étapes déjà franchies, pour dire à la personne ce qu'il lui reste. */
export async function passedSteps(db: Db, skillId: string): Promise<{ quiz: boolean; project: boolean }> {
  const [m] = await db.all<{ quiz: number; project: number }>(
    "SELECT quiz_passed_at IS NOT NULL AS quiz, project_validated_at IS NOT NULL AS project FROM mastery WHERE skill_id = ?", [skillId]);
  return { quiz: m?.quiz === 1, project: m?.project === 1 };
}

export const markStarted = (db: Db, skillId: string, now: Date = new Date()) => mark(db, skillId, "started_at", now);
export const markQuizPassed = (db: Db, skillId: string, now: Date = new Date()) => mark(db, skillId, "quiz_passed_at", now);
export const markProjectValidated = (db: Db, skillId: string, now: Date = new Date()) => mark(db, skillId, "project_validated_at", now);
