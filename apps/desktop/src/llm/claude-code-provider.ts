import type { AgentId, IpcCommands, LlmRequest, LlmResult, LlmUsage, Provider } from "@bbl/contracts";
import type { ZodError } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

type Invoke = <K extends "claude_status" | "llm_call" | "llm_cancel">(
  cmd: K,
  args: IpcCommands[K]["args"],
) => Promise<IpcCommands[K]["result"]>;

/** Une ligne de la table llm_call (section « Partir des traces réelles »). */
export interface LlmTrace {
  agent: AgentId;
  promptVersion: string;
  provider: "claude_code";
  model: string;
  effort: string;
  usage: LlmUsage;
  status: "ok" | "cli_error" | "invalid_schema" | "rate_limited";
  attempts: number;
}

export interface TraceSink {
  record(trace: LlmTrace): void | Promise<void>;
}

const ZERO: LlmUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: 0 };
const add = (a: LlmUsage, b: LlmUsage): LlmUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  durationMs: a.durationMs + b.durationMs,
  model: b.model ?? a.model,
});

let running = 0;
/** Vrai tant qu'un appel à Claude attend sa réponse, quel que soit l'écran qui l'a lancé. */
export const claudeBusy = () => running > 0;

/** Fournisseur V1 : le Claude Code CLI de l'utilisateur, appelé par le cœur Rust. */
export class ClaudeCodeProvider implements Provider {
  readonly id = "claude_code" as const;

  constructor(
    private readonly invoke: Invoke,
    private readonly traces: TraceSink,
  ) {}

  async status() {
    const s = await this.invoke("claude_status", {});
    if (!s.installed) return { ready: false, detail: "Claude Code n’est pas installé." };
    if (!s.loggedIn) return { ready: false, detail: "Claude Code est installé mais pas connecté : lance « claude » dans un terminal." };
    const how = s.authMethod ? ` (connexion : ${s.authMethod})` : "";
    const base = `Claude Code ${(s.version ?? "").replace(/\s*\(Claude Code\)$/, "")} connecté${how}.`.replace("  ", " ");
    if (s.apiKeyInEnv) {
      // On prévient sans retirer la clé : les conditions de Claude Code interdisent de désactiver un mode de connexion.
      return {
        ready: true,
        detail: `${base} Attention : une clé API (ANTHROPIC_API_KEY) est définie sur ce PC. Claude Code l’utilise avant ton abonnement, et cet usage est facturé.`,
      };
    }
    return { ready: true, detail: base };
  }

  async call<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    const jsonSchema = JSON.stringify(zodToJsonSchema(req.schema, { target: "jsonSchema7", $refStrategy: "none" }));
    let usage = ZERO;
    let input = req.input;
    // Une seule relance si la sortie ne respecte pas le schéma, en disant au modèle ce qui n'allait pas.
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (req.signal?.aborted) return { ok: false, error: "cancelled", message: "Appel annulé" };
      const callId = crypto.randomUUID();
      const onAbort = () => void this.invoke("llm_cancel", { callId }).catch(() => {});
      req.signal?.addEventListener("abort", onAbort, { once: true });
      running++;
      const res = await this.invoke("llm_call", {
        callId,
        agent: req.agent,
        route: req.route,
        systemPrompt: req.systemPrompt,
        input,
        jsonSchema,
        ...(req.images ? { images: req.images } : {}),
        ...(req.web ? { webDomains: req.web.domains } : {}),
      }).finally(() => {
        running--;
        req.signal?.removeEventListener("abort", onAbort);
      });
      const trace = (status: LlmTrace["status"]) =>
        this.traces.record({
          agent: req.agent,
          promptVersion: req.promptVersion,
          provider: "claude_code",
          model: usage.model ?? req.route.model,
          effort: req.route.effort,
          usage,
          status,
          attempts: attempt,
        });

      if ("error" in res && res.error.startsWith("cancelled")) {
        return { ok: false, error: "cancelled", message: "Appel annulé" };
      }
      if ("error" in res) {
        // invalid_schema ici : le CLI a déjà relancé en interne, on ne relance pas une seconde fois.
        const kind = res.error.startsWith("rate_limited") ? "rate_limited" : res.error.startsWith("invalid_schema") ? "invalid_schema" : "cli_error";
        await trace(kind);
        return { ok: false, error: kind, message: res.error, resumeAt: res.resumeAt };
      }
      usage = add(usage, res.usage);
      const parsed = safeJson(res.raw);
      const checked = req.schema.safeParse(parsed);
      if (checked.success) {
        await trace("ok");
        return { ok: true, value: checked.data, usage, attempts: attempt };
      }
      if (attempt === 2) {
        await trace("invalid_schema");
        return { ok: false, error: "invalid_schema", message: checked.error.message };
      }
      input = `${req.input}\n\n${retryNote(checked.error)}`;
    }
    throw new Error("inaccessible");
  }
}

/** Champs en défaut, sans recopier la réponse : les messages Zod peuvent citer du texte venu d'un contenu importé. */
function retryNote(error: ZodError): string {
  const issues = error.issues.slice(0, 5).map((i) => `- ${i.path.join(".") || "réponse entière"} : ${i.code}`);
  return ["## Correction demandée", "Ta réponse précédente ne respectait pas le format attendu :", ...issues, "Réponds de nouveau, uniquement avec le JSON complet et conforme au schéma."].join("\n");
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Écrit les traces dans la table llm_call (migration 001). */
export function sqlTraceSink(run: (sql: string, params: (string | number)[]) => void | Promise<void>, now = () => new Date()): TraceSink {
  return {
    record: (t) =>
      run(
        `INSERT INTO llm_call (id, agent, prompt_version, provider, model, effort, input_tokens, output_tokens,
          cache_read_tokens, duration_ms, status, attempts, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          crypto.randomUUID(), t.agent, t.promptVersion, t.provider, t.model, t.effort,
          t.usage.inputTokens, t.usage.outputTokens, t.usage.cacheReadTokens, t.usage.durationMs,
          t.status, t.attempts, now().toISOString(),
        ],
      ),
  };
}
