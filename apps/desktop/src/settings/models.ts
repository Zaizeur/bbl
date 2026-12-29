import type { AgentId, Model } from "@bbl/contracts";
import { openAppDb } from "../db/app-db";

/** Version demandée pour chaque réglage : à garder égale à `PINNED_MODELS` (src-tauri/src/claude.rs). */
export const EXPECTED_MODELS: Record<Model, string> = {
  haiku: "claude-haiku-5-5",
  sonnet: "claude-sonnet-5-6",
  opus: "claude-opus-5-6",
};

/** Dernier modèle qui a réellement répondu à chaque agent, lu dans les traces. */
export type LastModels = Partial<Record<AgentId, string>>;

export async function loadLastModels(db = openAppDb()): Promise<LastModels> {
  // Avec MAX(at), SQLite prend les autres colonnes sur la ligne la plus récente.
  const rows = await (await db).all<{ agent: AgentId; model: string }>(
    "SELECT agent, model, MAX(at) AS at FROM llm_call WHERE status = 'ok' AND provider = 'claude_code' GROUP BY agent",
    [],
  );
  return Object.fromEntries(rows.map((r) => [r.agent, r.model]));
}

/** « claude-sonnet-5-6 » → « Sonnet 5.6 » ; un identifiant d'une autre forme reste tel quel. */
export function modelName(id: string): string {
  const m = /^claude-(haiku|sonnet|opus)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/.exec(id);
  if (!m) return id;
  const [, family = "", major, minor] = m;
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
}

/**
 * Nom du modèle qui a répondu, et la version attendue s'il est de la même famille mais d'une autre version.
 * Une autre famille n'est pas signalée : le réglage a pu changer depuis cet appel.
 */
export function modelNote(served: string, chosen: Model): { name: string; expected: string | null } {
  const name = modelName(served);
  const expected = modelName(EXPECTED_MODELS[chosen]);
  const sameFamily = name.split(" ")[0] === expected.split(" ")[0];
  return { name, expected: sameFamily && name !== expected ? expected : null };
}
