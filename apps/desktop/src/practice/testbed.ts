import { AGENT_BENCH } from "./agent";
import type { Bench } from "./bench";
import { DOCUMENT_BENCH } from "./documents";
import { TICKET_BENCH } from "./tickets";

/** Les bancs d'essai de l'application, par leur valeur de practice_project.testbed. */
export const BENCHES: Record<Bench["id"], Bench> = { tickets: TICKET_BENCH, documents: DOCUMENT_BENCH, agent: AGENT_BENCH };
