import type { LlmRequest, LlmResult, Provider } from "@bbl/contracts";

/** Une réponse enregistrée : la sortie brute d'un agent pour une entrée donnée. */
export interface Recording {
  agent: string;
  promptVersion: string;
  input: string;
  output: unknown;
}

const key = (agent: string, promptVersion: string, input: string) => `${agent}\u0000${promptVersion}\u0000${input}`;

/**
 * Faux fournisseur : rejoue des réponses enregistrées, sans réseau ni quota.
 * Les sorties passent par le même schéma Zod que le vrai fournisseur, pour que
 * les tests attrapent une fixture qui ne respecte plus le contrat.
 */
export class FakeProvider implements Provider {
  readonly id = "fake" as const;
  readonly calls: { agent: string; input: string }[] = [];
  private readonly byKey = new Map<string, unknown>();

  constructor(recordings: Recording[] = [], private readonly opts: { rateLimitAfter?: number } = {}) {
    for (const r of recordings) this.byKey.set(key(r.agent, r.promptVersion, r.input), r.output);
  }

  record(r: Recording): void {
    this.byKey.set(key(r.agent, r.promptVersion, r.input), r.output);
  }

  async status() {
    return { ready: true, detail: "Fournisseur factice (réponses enregistrées)" };
  }

  async call<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    if (req.signal?.aborted) return { ok: false, error: "cancelled", message: "Appel annulé" };
    this.calls.push({ agent: req.agent, input: req.input });
    const limit = this.opts.rateLimitAfter;
    if (limit !== undefined && this.calls.length > limit) {
      return { ok: false, error: "rate_limited", message: "Limite d'abonnement simulée", resumeAt: "2026-01-01T05:00:00Z" };
    }
    const k = key(req.agent, req.promptVersion, req.input);
    if (!this.byKey.has(k)) {
      return { ok: false, error: "cli_error", message: `Aucune réponse enregistrée pour ${req.agent}@${req.promptVersion}` };
    }
    const parsed = req.schema.safeParse(this.byKey.get(k));
    if (!parsed.success) return { ok: false, error: "invalid_schema", message: parsed.error.message };
    const usage = { inputTokens: Math.ceil(req.input.length / 4), outputTokens: 100, cacheReadTokens: 0, durationMs: 1 };
    return { ok: true, value: parsed.data, usage, attempts: 1 };
  }
}
