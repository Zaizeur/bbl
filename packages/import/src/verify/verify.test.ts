import { PRESETS, type LlmRequest, type Provider } from "@bbl/contracts";
import { JSDOM } from "jsdom";
import { expect, test, vi } from "vitest";
import type { Conflict, ConflictSide } from "../relations/arbitrate";
import { verifyConflict, type VerifyDeps } from "./index";

const side = (id: string, text: string, product: string | null): ConflictSide =>
  ({ id, text, quote: text, status: "contested", product, title: id, domain: null, publishedAt: null });
const conflict: Conflict = {
  old: side("o", "Claude Code coûte 20 dollars par mois.", "Claude Code"),
  fresh: side("n", "Claude Code est gratuit.", "Claude Code"),
};
const QUOTE = "Claude Code is included in the Pro plan at $20 per month.";
const URL_OK = "https://claude.com/pricing";
const good = { verdict: "old", url: URL_OK, quote: QUOTE, explanation: "La page des tarifs le dit." };

function setup(answer: object, page: Partial<{ status: number; body: string; finalUrl: string }> = {}) {
  const calls: LlmRequest<unknown>[] = [];
  const provider = {
    call: async (req: LlmRequest<unknown>) => {
      calls.push(req);
      return { ok: true, value: req.schema.parse(answer), usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, durationMs: 1 }, attempts: 1 };
    },
  } as unknown as Provider;
  const fetch = vi.fn(async (url: string) => ({ status: 200, body: `<body><h1>Pricing</h1><p>Claude Code is included in the <b>Pro</b> plan at $20 per month.</p></body>`, finalUrl: url, ...page }));
  const deps: VerifyDeps = { provider, route: PRESETS.balanced.web_verifier, fetch, parseHtml: (h) => new JSDOM(h).window.document };
  return { deps, calls, fetch };
}

test("verdict accepté : page officielle relue et citation retrouvée, lecture limitée aux hôtes de l'éditeur", async () => {
  const { deps, calls } = setup(good);
  expect(await verifyConflict(conflict, deps)).toMatchObject({ status: "verified", verdict: "old", publisher: "Anthropic", url: URL_OK });
  expect(calls[0]!.web!.domains).toContain("claude.com");
  expect(calls[0]!.web!.domains).not.toContain("openai.com");
});

test("refuse une page non officielle, d'un autre éditeur ou en http, sans la télécharger", async () => {
  for (const url of ["https://blog.example.com/a", "https://openai.com/pricing", "http://claude.com/pricing", "pas une adresse"]) {
    const { deps, fetch } = setup({ ...good, url });
    expect((await verifyConflict(conflict, deps)).status).toBe("inconclusive");
    expect(fetch).not.toHaveBeenCalled();
  }
});

test("refuse une citation absente ou trop courte, une page en erreur ou redirigée ailleurs", async () => {
  const cases = [
    setup({ ...good, quote: "Claude Code is free for everyone, forever." }),
    setup({ ...good, quote: "Pro plan" }),
    setup(good, { status: 404 }),
    setup(good, { finalUrl: "https://example.com/x" }),
  ];
  for (const { deps } of cases) expect((await verifyConflict(conflict, deps)).status).toBe("inconclusive");
});

test("aucun appel sans éditeur connu ; « unknown » ne propose rien", async () => {
  const none = setup(good);
  const other: Conflict = { old: side("o", "a", "Zed"), fresh: side("n", "b", null) };
  expect(await verifyConflict(other, none.deps)).toEqual({ status: "no_official" });
  expect(none.calls).toHaveLength(0);
  const unknown = setup({ verdict: "unknown", url: "", quote: "", explanation: "Rien trouvé." });
  expect((await verifyConflict(conflict, unknown.deps)).status).toBe("inconclusive");
});
