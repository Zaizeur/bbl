import { forgetting_curve, FSRS, generatorParameters, Rating } from "ts-fsrs";

/** Réponse à une carte, des quatre notes FSRS. */
export type Grade = "again" | "hard" | "good" | "easy";

const RATINGS = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good, easy: Rating.Easy } as const;
const DAY = 86_400_000;

/** Sans paliers d'apprentissage ni hasard : le calcul reste reproductible. */
const PARAMS = generatorParameters({ enable_short_term: false, enable_fuzz: false });
const fsrs = new FSRS(PARAMS);

/** Champs FSRS d'une ligne `review_card`. */
export interface CardState {
  stability: number;
  difficulty: number;
  /** Instant où la probabilité de rappel tombe à 90 % (seuil de la diode jaune). */
  dueAt: string;
  lapses: number;
}

/**
 * Par définition de FSRS, la stabilité est le nombre de jours au bout duquel le rappel vaut 90 %.
 * La dernière révision se déduit donc de l'échéance, sans colonne supplémentaire.
 */
function elapsedDays(card: CardState, now: Date): number {
  const reviewedAt = Date.parse(card.dueAt) - card.stability * DAY;
  return Math.max(0, (now.getTime() - reviewedAt) / DAY);
}

/** Probabilité de se souvenir de la carte à l'instant donné (0..1). */
export function retrievability(card: CardState, now: Date): number {
  return forgetting_curve(PARAMS.w, elapsedDays(card, now), card.stability);
}

/** Nouvel état après une réponse ; `card` vaut null pour la toute première. */
export function schedule(card: CardState | null, grade: Grade, now: Date): CardState {
  const memory = card && { stability: card.stability, difficulty: card.difficulty };
  const next = fsrs.next_state(memory, card ? elapsedDays(card, now) : 0, RATINGS[grade]);
  return {
    stability: next.stability,
    difficulty: next.difficulty,
    dueAt: new Date(now.getTime() + next.stability * DAY).toISOString(),
    lapses: card ? card.lapses + (grade === "again" ? 1 : 0) : 0,
  };
}
