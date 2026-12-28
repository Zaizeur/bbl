import type { z } from "zod";
import { Project } from "../practice/project";
import type { Db } from "../queue/task-queue";
import { isExpired, Question, Quiz } from "../quiz/quiz";
import { Video } from "../video/script";
import type { Dossier } from "./dossier";
import { isUnsafe } from "./lessons";

/** Ce qui dépend du cours et a perdu une preuve. */
export interface Impact {
  questions: number;
  scenes: number;
  /** Étapes du mini-projet en cours. */
  steps: number;
  cards: number;
}

const parse = <S extends z.ZodTypeAny>(schema: S, json: string | null | undefined): z.output<S> | null => {
  try {
    return schema.safeParse(JSON.parse(json ?? "null")).data ?? null;
  } catch {
    return null;
  }
};

export async function readImpact(db: Db, d: Dossier, lessonId: string): Promise<Impact> {
  const [lesson] = await db.all<{ quiz: string | null; video: string | null }>("SELECT quiz, video_scenes AS video FROM lesson WHERE id = ?", [lessonId]);
  const [project] = await db.all<{ project: string }>(
    "SELECT project FROM practice_project WHERE skill_id = ? AND stale = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1", [d.skill.id]);
  const cards = await db.all<{ question: string }>("SELECT question FROM review_card WHERE skill_id = ?", [d.skill.id]);
  return {
    questions: parse(Quiz, lesson?.quiz)?.questions.filter((q) => isExpired(q, d)).length ?? 0,
    scenes: parse(Video, lesson?.video)?.scenes.filter((s) => s.support.some((p) => isUnsafe(p, d))).length ?? 0,
    steps: parse(Project, project?.project)?.steps.filter((s) => isUnsafe({ claimIds: s.claimIds, quote: null }, d)).length ?? 0,
    cards: cards.filter((c) => { const q = parse(Question, c.question); return q !== null && isExpired(q, d); }).length,
  };
}
