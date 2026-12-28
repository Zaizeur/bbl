import { z } from "zod";

export const Model = z.enum(["haiku", "sonnet", "opus"]);
export const Effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type Model = z.infer<typeof Model>;
export type Effort = z.infer<typeof Effort>;

/** Les 8 agents LLM de la spec (section « Agents : la plus petite architecture qui marche »). */
export const AgentId = z.enum([
  "extractor",
  "relation_judge",
  "web_verifier",
  "author",
  "pedagogy_verifier",
  "grader",
  "designer",
  "reviewer",
]);
export type AgentId = z.infer<typeof AgentId>;

export const LlmRoute = z.object({ model: Model, effort: Effort, enabled: z.boolean() });
export type LlmRoute = z.infer<typeof LlmRoute>;

export const Preset = z.enum(["economy", "balanced", "max_quality"]);
export type Preset = z.infer<typeof Preset>;

const r = (model: Model, effort: Effort, enabled = true): LlmRoute => ({ model, effort, enabled });

/** Préréglages Économe / Équilibré (défaut) / Qualité max, repris du tableau de la spec. Auteur Équilibré : medium, mesuré le 24 déc. 2026 (docs/pr-auteur.md). Correcteur Équilibré : Sonnet, mesuré le 28 déc. 2026 (docs/pr-correcteur-sonnet.md). */
export const PRESETS: Record<Preset, Record<AgentId, LlmRoute>> = {
  economy: {
    extractor: r("haiku", "medium"),
    relation_judge: r("haiku", "low"),
    web_verifier: r("sonnet", "low", false),
    author: r("sonnet", "medium"),
    pedagogy_verifier: r("haiku", "medium"),
    grader: r("haiku", "low"),
    designer: r("sonnet", "medium"),
    reviewer: r("haiku", "medium"),
  },
  balanced: {
    extractor: r("sonnet", "medium"),
    relation_judge: r("haiku", "low"),
    web_verifier: r("sonnet", "low"),
    author: r("sonnet", "medium"),
    pedagogy_verifier: r("sonnet", "low"),
    grader: r("sonnet", "low"),
    designer: r("sonnet", "high"),
    reviewer: r("sonnet", "medium"),
  },
  max_quality: {
    extractor: r("sonnet", "high"),
    relation_judge: r("sonnet", "low"),
    web_verifier: r("sonnet", "medium"),
    author: r("opus", "high"),
    pedagogy_verifier: r("sonnet", "medium"),
    grader: r("sonnet", "low"),
    designer: r("opus", "high"),
    reviewer: r("opus", "medium"),
  },
};

/** Image jointe à un appel (capture d'écran à transcrire) : contenu non fiable, comme tout texte importé. */
export interface LlmImage {
  mediaType: "image/png" | "image/jpeg";
  /** Octets en base64, sans préfixe « data: ». */
  data: string;
}

export interface LlmRequest<T> {
  agent: AgentId;
  promptVersion: string;
  route: LlmRoute;
  systemPrompt: string;
  /** Dossier de connaissances : début stable, partie variable à la fin (cache de prompt). */
  input: string;
  /** Envoyées après `input`, dans l'ordre. */
  images?: LlmImage[];
  /**
   * Seul le Vérificateur web s'en sert : donne WebSearch et WebFetch, la lecture de pages étant
   * limitée à ces hôtes. Sans ce champ, l'appel n'a aucun outil.
   */
  web?: { domains: string[] };
  schema: z.ZodType<T>;
  signal?: AbortSignal;
}

export const LlmUsage = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  /** Identifiant réel du modèle servi (ex. claude-sonnet-5-6), quand le CLI le donne. */
  model: z.string().optional(),
});
export type LlmUsage = z.infer<typeof LlmUsage>;

export type LlmResult<T> =
  | { ok: true; value: T; usage: LlmUsage; attempts: number }
  | { ok: false; error: "cli_error" | "invalid_schema" | "rate_limited" | "cancelled"; message: string; resumeAt?: string };

/** Contrat commun : Claude Code CLI en V1, faux fournisseur en test, clé API plus tard. */
export interface Provider {
  readonly id: "claude_code" | "fake" | "api";
  status(): Promise<{ ready: boolean; detail: string }>;
  call<T>(req: LlmRequest<T>): Promise<LlmResult<T>>;
}
