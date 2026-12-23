import type { ClaimStatus, Source } from "@bbl/contracts";

export type Trust = Source["trustLevel"];
export type Relation = "same" | "refines" | "contradicts" | "replaces" | "unrelated";

const norm = (p: string | null) => p?.trim().toLowerCase() || null;

/**
 * Le niveau A dépend du produit : un éditeur n'est officiel que sur ses propres produits
 * (un blog OpenAI n'est pas une source officielle sur Claude). Ailleurs, il compte comme B.
 */
export function effectiveTrust(sourceTrust: Trust, sourceProduct: string | null, claimProduct: string | null, userTrusted = false): Trust {
  // Une source que l'utilisateur a marquée fiable compte au moins comme B (spec, niveaux de confiance).
  if (sourceTrust !== "A") return userTrusted ? "B" : sourceTrust;
  const s = norm(sourceProduct);
  const c = norm(claimProduct);
  return s && c && (c === s || c.startsWith(`${s} `)) ? "A" : "B";
}

/** Statut à l'arrivée : une pratique venant d'une source C est « à tester ». */
export function initialStatus(sort: "fact" | "practice", trust: Trust): ClaimStatus {
  return sort === "practice" && trust === "C" ? "to_test" : "current";
}

export interface Decision {
  newStatus?: ClaimStatus;
  oldStatus?: ClaimStatus;
  /** L'ancienne affirmation est remplacée par la nouvelle (superseded_by). */
  supersede: boolean;
  /** Type stocké dans claim_relation, ou null si rien à garder. */
  stored: "replaces" | "refines" | "contradicts" | null;
}

/** Règles de confiance (code, gratuit) : seul A rend obsolète ; B et C ne peuvent que contester. */
export function decide(relation: Relation, newTrust: Trust, oldTrust: Trust): Decision {
  if (relation === "refines") return { supersede: false, stored: "refines" };
  if (relation !== "contradicts" && relation !== "replaces") return { supersede: false, stored: null };
  if (newTrust === "A") return { oldStatus: "obsolete", supersede: true, stored: relation };
  if (oldTrust === "A") return { newStatus: "contested", supersede: false, stored: relation };
  return { newStatus: "contested", oldStatus: "contested", supersede: false, stored: relation };
}
