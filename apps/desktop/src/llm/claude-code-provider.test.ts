import { PRESETS } from "@bbl/contracts";
import { expect, test, vi } from "vitest";
import { z } from "zod";
import { ClaudeCodeProvider, type LlmTrace } from "./claude-code-provider";

const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 80, durationMs: 900 };
const schema = z.object({ summary: z.string() });
const req = { agent: "extractor" as const, promptVersion: "v1", route: PRESETS.balanced.extractor, systemPrompt: "s", input: "i", schema };

function setup(responses: unknown[]) {
  const traces: LlmTrace[] = [];
  const invoke = vi.fn(async () => responses.shift());
  const p = new ClaudeCodeProvider(invoke as never, { record: (t) => void traces.push(t) });
  return { p, invoke, traces };
}

test("valide la sortie, envoie le schéma JSON et trace l’appel", async () => {
  const { p, invoke, traces } = setup([{ raw: '{"summary":"ok"}', usage }]);
  const r = await p.call(req);
  expect(r).toEqual({ ok: true, value: { summary: "ok" }, usage, attempts: 1 });
  const args = invoke.mock.calls[0] as unknown as [string, { jsonSchema: string }];
  expect(JSON.parse(args[1].jsonSchema).required).toEqual(["summary"]);
  expect(traces).toMatchObject([{ status: "ok", model: "sonnet", attempts: 1 }]);
});

test("relance une seule fois si le schéma est invalide et cumule l’usage", async () => {
  const { p, invoke, traces } = setup([{ raw: "{}", usage }, { raw: "pas du json", usage }]);
  const r = await p.call(req);
  expect(!r.ok && r.error).toBe("invalid_schema");
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(traces).toMatchObject([{ status: "invalid_schema", attempts: 2, usage: { inputTokens: 200 } }]);
});

test("la relance signale les champs en défaut, l'entrée d'origine restant en tête", async () => {
  const { p, invoke } = setup([{ raw: '{"summary":3}', usage }, { raw: '{"summary":"ok"}', usage }]);
  expect(await p.call(req)).toMatchObject({ ok: true, value: { summary: "ok" }, attempts: 2 });
  const inputs = (invoke.mock.calls as unknown as [string, { input: string }][]).map((c) => c[1].input);
  expect(inputs[0]).toBe("i");
  expect(inputs[1]).toMatch(/^i\n\n## Correction demandée/);
  expect(inputs[1]).toContain("- summary : invalid_type");
});

test("remonte la limite d’abonnement sans relancer", async () => {
  const { p, invoke, traces } = setup([{ error: "rate_limited: usage limit reached" }]);
  const r = await p.call(req);
  expect(!r.ok && r.error).toBe("rate_limited");
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(traces[0]?.status).toBe("rate_limited");
});

test("statut : guide l’utilisateur s’il n’est pas connecté", async () => {
  const { p } = setup([{ installed: true, version: "2.1.0", loggedIn: false }]);
  expect(await p.status()).toMatchObject({ ready: false });
});

test("statut : le nom ajouté par la commande après son numéro n’est pas répété", async () => {
  const { p } = setup([{ installed: true, version: "2.1.319 (Claude Code)", loggedIn: true }]);
  expect(await p.status()).toEqual({ ready: true, detail: "Claude Code 2.1.319 connecté." });
});

test("annulation : arrête l’appel en cours côté Rust", async () => {
  const ctrl = new AbortController();
  const calls: [string, Record<string, unknown>][] = [];
  let finish: (v: unknown) => void = () => {};
  const invoke = vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    calls.push([cmd, args]);
    if (cmd === "llm_call") return new Promise((r) => (finish = r));
    if (cmd === "llm_cancel") return finish({ error: "cancelled: appel annulé" }), true;
  });
  const p = new ClaudeCodeProvider(invoke as never, { record: () => {} });
  const pending = p.call({ ...req, signal: ctrl.signal });
  await Promise.resolve();
  ctrl.abort();
  const r = await pending;
  expect(!r.ok && r.error).toBe("cancelled");
  const callId = calls[0]![1].callId;
  expect(calls[1]).toEqual(["llm_cancel", { callId }]);
});

test("traces : vrai nom du modèle quand le CLI le donne", async () => {
  const { p, traces } = setup([{ raw: '{"summary":"ok"}', usage: { ...usage, model: "claude-sonnet-5-6" } }]);
  await p.call(req);
  expect(traces[0]?.model).toBe("claude-sonnet-5-6");
});

test("statut : signale une clé API qui passerait avant l’abonnement", async () => {
  const { p } = setup([{ installed: true, version: "2.1.355", loggedIn: true, authMethod: "claude.ai", apiKeyInEnv: true }]);
  const s = await p.status();
  expect(s.ready).toBe(true);
  expect(s.detail).toMatch(/connexion : claude\.ai/);
  expect(s.detail).toMatch(/clé API.*facturé/);
});

test("web : les hôtes autorisés partent avec l’appel, et seulement s’ils sont demandés", async () => {
  const { p, invoke } = setup([{ raw: '{"summary":"ok"}', usage }, { raw: '{"summary":"ok"}', usage }]);
  await p.call({ ...req, web: { domains: ["docs.mistral.ai"] } });
  await p.call(req);
  const args = (invoke.mock.calls as unknown as [string, { webDomains?: string[] }][]).map((c) => c[1]);
  expect(args[0]!.webDomains).toEqual(["docs.mistral.ai"]);
  expect("webDomains" in args[1]!).toBe(false);
});
