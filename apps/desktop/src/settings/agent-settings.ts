import { AgentId, Effort, LlmRoute, Model, PRESETS, Preset, type AgentId as AgentIdT, type LlmRoute as Route } from "@bbl/contracts";
import { z } from "zod";
import { settingsStore } from "../db/settings-store";

/** Libellés français des 8 agents (Spec v2, section Agents). */
export const AGENT_LABELS: Record<AgentIdT, { label: string; stage: string; role: string }> = {
  extractor: { label: "Extracteur", stage: "Classer", role: "Résumé, affirmations citées, typologie et place dans l’arbre." },
  relation_judge: { label: "Juge de relations", stage: "Classer", role: "Confirme, contredit ou remplace les affirmations proches." },
  web_verifier: { label: "Vérificateur web", stage: "Classer", role: "Vérifie à la demande une affirmation contestée." },
  author: { label: "Auteur", stage: "Enseigner", role: "Cours, vidéo et quiz." },
  pedagogy_verifier: { label: "Vérificateur pédagogique", stage: "Enseigner", role: "Relit chaque cours : ce qu’il affirme doit être dans tes sources." },
  grader: { label: "Correcteur", stage: "Enseigner", role: "Corrige les réponses ouvertes et explique l’erreur." },
  designer: { label: "Concepteur", stage: "Pratiquer", role: "Mini-projet, vérifications et solution de référence." },
  reviewer: { label: "Relecteur", stage: "Pratiquer", role: "Relit ton projet après les vérifications." },
};

/** Agents réellement appelés par l'app : les autres n'auraient aucun effet. */
export const ACTIVE_AGENTS: AgentIdT[] = ["extractor", "relation_judge", "web_verifier", "author", "pedagogy_verifier", "grader", "designer", "reviewer"];

export const PRESET_LABELS: Record<z.infer<typeof Preset>, string> = {
  economy: "Économe",
  balanced: "Équilibré",
  max_quality: "Qualité max",
};

export const MODEL_LABELS: Record<z.infer<typeof Model>, string> = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus" };
export const EFFORT_LABELS: Record<z.infer<typeof Effort>, string> = { low: "Faible", medium: "Moyen", high: "Élevé", xhigh: "Très élevé", max: "Maximal" };

/** Ce qu'on enregistre : un préréglage et les écarts agent par agent. */
export const AgentSettings = z.object({
  preset: Preset,
  overrides: z.record(AgentId, LlmRoute.partial()).default({}),
});
export type AgentSettings = z.infer<typeof AgentSettings>;

export const DEFAULT_SETTINGS: AgentSettings = { preset: "balanced", overrides: {} };

export function resolveRoute(s: AgentSettings, agent: AgentIdT): Route {
  return { ...PRESETS[s.preset][agent], ...s.overrides[agent] };
}

/** Applique un préréglage : efface les écarts (« s’applique en un clic, puis chaque agent peut s’en écarter »). */
export function applyPreset(preset: z.infer<typeof Preset>): AgentSettings {
  return { preset, overrides: {} };
}

/** Modifie un agent ; un écart identique au préréglage est retiré. */
export function setAgent(s: AgentSettings, agent: AgentIdT, patch: Partial<Route>): AgentSettings {
  const base = PRESETS[s.preset][agent];
  const merged = { ...s.overrides[agent], ...patch };
  const diff = Object.fromEntries(Object.entries(merged).filter(([k, v]) => base[k as keyof Route] !== v));
  const overrides = { ...s.overrides };
  if (Object.keys(diff).length) overrides[agent] = diff;
  else delete overrides[agent];
  return { ...s, overrides };
}

export const isCustomized = (s: AgentSettings, agent: AgentIdT) => agent in s.overrides;

const KEY = "bbl.agent-settings.v1";

/** Enregistré dans la base locale. Une valeur illisible revient aux réglages par défaut. */
export function loadSettings(storage: Pick<Storage, "getItem"> = settingsStore): AgentSettings {
  try {
    const parsed = AgentSettings.safeParse(JSON.parse(storage.getItem(KEY) ?? "null"));
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: AgentSettings, storage: Pick<Storage, "setItem"> = settingsStore) {
  storage.setItem(KEY, JSON.stringify(s));
}
