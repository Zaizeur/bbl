import type { ClaimStatus, Mastery } from "./entities";

export const DIODES = ["red", "orange", "yellow", "green", "blue", "grey"] as const;
export type Diode = (typeof DIODES)[number];

export interface DiodeInput {
  mastery: Mastery | null;
  /** Affirmations liées à la compétence avec leur poids (skill_claim.weight). */
  claims: { status: ClaimStatus; weight: number }[];
  /** Probabilité de rappel FSRS (0..1), null si aucune carte. */
  retrievability: number | null;
}

/** Poids à partir duquel une affirmation contestée rend la diode orange. */
export const KEY_CLAIM_WEIGHT = 0.5;

/** Règle de la spec : l'état le plus urgent gagne (rouge > orange > jaune > vert > bleu > gris). */
export function computeDiode({ mastery, claims, retrievability }: DiodeInput): Diode {
  const total = claims.reduce((s, c) => s + c.weight, 0);
  const obsolete = claims.filter((c) => c.status === "obsolete").reduce((s, c) => s + c.weight, 0);
  if (total > 0 && obsolete / total > 0.5) return "red";
  if (claims.some((c) => c.status === "contested" && c.weight >= KEY_CLAIM_WEIGHT)) return "orange";
  const acquired = Boolean(mastery?.quizPassedAt && mastery.projectValidatedAt);
  if (acquired) return retrievability !== null && retrievability < 0.9 ? "yellow" : "green";
  if (mastery?.startedAt || mastery?.quizPassedAt || mastery?.projectValidatedAt) return "blue";
  return "grey";
}
