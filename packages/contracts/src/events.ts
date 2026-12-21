import type { ClaimStatus } from "./entities";
import type { Diode } from "./diode";

/** Catalogue d'événements entre workstreams (seul canal en dehors des dépôts). */
export interface BblEvents {
  "claim.status_changed": { claimId: string; from: ClaimStatus; to: ClaimStatus; cause: "source" | "verification" | "arbitration" };
  "skill.proposed": { itemId: string; slug: string; title: string };
  "quiz.completed": { lessonId: string; skillId: string; score: number; passed: boolean };
  "project.validated": { skillId: string; projectId: string };
  "diode.changed": { skillId: string; from: Diode; to: Diode };
  "queue.paused": { reason: "rate_limit" | "user_cap"; resumeAt?: string };
  "queue.resumed": Record<string, never>;
}
export type BblEventName = keyof BblEvents;
