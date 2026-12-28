import { loadDossier, type Dossier } from "../lesson/dossier";
import { applyReview, dueCards, type ReviewCard } from "../mastery/repo";
import type { Grade } from "../mastery/schedule";
import type { Db } from "../queue/task-queue";
import { isCorrect, isExpired, Question, type Answer } from "../quiz/quiz";

export interface DueQuestion {
  cardId: string;
  skillId: string;
  skillTitle: string;
  question: Question;
  /** Titre et site de chaque source, pour la correction. */
  sources: Record<string, string>;
}

export interface Review {
  /** La plus en retard d'abord. */
  due: DueQuestion[];
  /** Cartes échues mais non posées : leur preuve n'est plus sûre. */
  skipped: number;
}

/** Ce que l'écran de révision voit. */
export interface Reviews {
  load(): Promise<Review>;
  /**
   * Corrige et replanifie ; sans effet si la carte n'est plus due.
   * Une bonne réponse compte « bien » : la fonction rendue permet de la dire difficile ou facile.
   */
  answer(cardId: string, question: Question, answer: Answer, selfGrade?: Grade): Promise<Regrade | undefined>;
}

export type Regrade = (grade: "hard" | "easy") => Promise<void>;

function parseQuestion(card: ReviewCard): Question | null {
  try {
    return Question.safeParse(JSON.parse(card.question)).data ?? null;
  } catch {
    return null;
  }
}

/** Cartes échues, sans celles dont la preuve n'est plus sûre. La question est nulle si la carte est illisible. */
export async function liveDueCards(db: Db, now: Date) {
  const cards = await dueCards(db, now);
  const dossiers = new Map<string, Dossier | null>();
  const live: { card: ReviewCard; question: Question | null; dossier: Dossier | null }[] = [];
  for (const card of cards) {
    if (!dossiers.has(card.skillId)) dossiers.set(card.skillId, await loadDossier(db, card.skillId));
    const dossier = dossiers.get(card.skillId) ?? null;
    const question = parseQuestion(card);
    if (question && dossier && isExpired(question, dossier)) continue;
    live.push({ card, question, dossier });
  }
  return { live, total: cards.length };
}

/** Les questions qui peuvent être posées maintenant. */
export async function loadReview(db: Db, now: Date = new Date()): Promise<Review> {
  const { live, total } = await liveDueCards(db, now);
  const due = live.flatMap(({ card, question, dossier: d }): DueQuestion[] => (!question || !d ? [] : [{
    cardId: card.id,
    skillId: card.skillId,
    skillTitle: d.skill.title,
    // L'ordre des réponses dépend de l'identifiant : il change à chaque échéance, pour ne pas retenir une position.
    question: { ...question, id: `${question.id}:${card.dueAt}` },
    sources: Object.fromEntries(d.items.map((i) => [i.id, [i.title, i.domain].filter(Boolean).join(" · ")])),
  }]));
  // Une carte illisible n'est pas posée, mais ce n'est pas un changement de source.
  return { due, skipped: total - live.length };
}

export function createReviews(open: () => Promise<Db>, now: () => Date = () => new Date()): Reviews {
  const busy = new Set<string>();
  return {
    load: async () => loadReview(await open(), now()),
    answer: async (cardId, question, answer, selfGrade) => {
      // Aucun appel à Claude ici : une réponse écrite se note par la personne.
      if (question.kind === "short" && selfGrade === undefined) throw new Error("réponse non notée.");
      // Un double clic ne doit pas compter deux révisions.
      if (busy.has(cardId)) return undefined;
      busy.add(cardId);
      try {
        const db = await open();
        const at = now();
        const card = (await dueCards(db, at)).find((c) => c.id === cardId);
        if (!card) return undefined;
        const grade: Grade = selfGrade ?? (isCorrect(question, answer) ? "good" : "again");
        await applyReview(db, card, grade, at);
        if (selfGrade !== undefined || grade === "again") return undefined;
        return async (other) => void (await applyReview(db, card, other, at));
      } finally {
        busy.delete(cardId);
      }
    },
  };
}
