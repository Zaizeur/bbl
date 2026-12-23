// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { expect, test, vi } from "vitest";
import { FakeProvider } from "@bbl/demo";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import type { Db } from "../queue/task-queue";
import { createClasser, toInput } from "./runtime";

const migration = ["001_init", "002_relevance_reason"]
  .map((n) => readFileSync(new URL(`../../../../packages/contracts/migrations/${n}.sql`, import.meta.url), "utf8")).join("\n");
const TEXT = "Le cache de prompt réduit le coût des appels répétés quand le début du prompt reste identique d'un appel à l'autre. "
  + "Il faut placer les instructions et les documents stables au début, puis la question variable à la fin du message envoyé.";

function setup(provider = new FakeProvider()) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  const classer = createClasser({
    db, provider, settings: () => DEFAULT_SETTINGS, extractPdf: async () => null,
    fetch: async () => { throw new Error("hors ligne"); },
    parseHtml: (html, url) => new JSDOM(html, { url }).window.document,
  });
  return { sqlite, ...classer };
}

test("un texte est importé, l'analyse part seule et la panne est affichée", async () => {
  const { api, kick } = setup();
  const seen = vi.fn();
  api.subscribe(seen);
  expect(await api.submit(TEXT)).toEqual({ message: "Importé : l'analyse est en file.", accepted: true });
  await kick();
  expect(seen).toHaveBeenCalled();
  expect(await api.list()).toMatchObject([{ status: "pending" }]);
  expect(api.notice()).toContain("Analyse en échec");
});

test("limite d'abonnement : pause annoncée, rien n'est perdu", async () => {
  const { api, kick, sqlite } = setup(new FakeProvider([], { rateLimitAfter: 0 }));
  await api.submit(TEXT);
  await kick();
  expect(api.notice()).toContain("Limite d'abonnement atteinte");
  expect(sqlite.prepare("SELECT status, attempts FROM task_queue").get()).toMatchObject({ status: "queued", attempts: 0 });
});

test("lien injoignable : remis en file ; lien non pris en charge : message direct", async () => {
  const { api, sqlite } = setup();
  expect((await api.submit("https://blog.example.com/a")).message).toContain("Lien ajouté");
  expect(sqlite.prepare("SELECT kind FROM task_queue").all()).toEqual([{ kind: "import" }]);
  expect(await api.submit("https://youtu.be/abc")).toMatchObject({ accepted: false, message: expect.stringContaining("transcription") });
});

test("un lien YouTube ou X suivi d'un texte garde sa source, les autres restent du texte libre", () => {
  expect(toInput("https://youtu.be/abc")).toEqual({ kind: "url", url: "https://youtu.be/abc" });
  expect(toInput("https://youtu.be/abc\n\nBonjour à tous")).toEqual({ kind: "text", url: "https://youtu.be/abc", text: "Bonjour à tous" });
  expect(toInput("https://anthropic.com/a\nun commentaire")).toEqual({ kind: "text", text: "https://anthropic.com/a\nun commentaire" });
});
