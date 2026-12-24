// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { expect, test, vi } from "vitest";
import { FakeProvider } from "@bbl/demo";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import type { Db } from "../queue/task-queue";
import { createClasser, toInput, resumeLabel } from "./runtime";

const migration = ["001_init", "002_relevance_reason"]
  .map((n) => readFileSync(new URL(`../../../../packages/contracts/migrations/${n}.sql`, import.meta.url), "utf8")).join("\n");
const TEXT = "Le cache de prompt réduit le coût des appels répétés quand le début du prompt reste identique d'un appel à l'autre. "
  + "Il faut placer les instructions et les documents stables au début, puis la question variable à la fin du message envoyé.";

function setup(provider = new FakeProvider()) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  const classer = createClasser({
    db, provider, settings: () => DEFAULT_SETTINGS, workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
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

test("une analyse abandonnée après trois essais se relance, sans doubler la tâche", async () => {
  const { api, kick, sqlite } = setup();
  await api.submit(TEXT);
  await kick();
  const [row] = await api.list();
  expect(row).toMatchObject({ status: "pending", retry: true });
  await Promise.all([api.retry(row!.id), api.retry(row!.id)]);
  await kick();
  expect(sqlite.prepare("SELECT status, attempts FROM task_queue").all()).toEqual([{ status: "failed", attempts: 3 }]);
});

test("un contenu resté sans tâche peut être relancé", async () => {
  const { api, kick, sqlite } = setup();
  await api.submit(TEXT);
  await kick();
  sqlite.exec("DELETE FROM task_queue");
  const [row] = await api.list();
  expect(row!.retry).toBe(true);
  await Promise.all([api.retry(row!.id), api.retry(row!.id)]);
  expect(sqlite.prepare("SELECT kind FROM task_queue").all()).toEqual([{ kind: "classify" }]);
});

test("un lien abandonné reste visible et repart avec trois nouveaux essais", async () => {
  const { api, kick, sqlite } = setup();
  await api.submit("https://blog.example.com/a");
  await kick();
  const [link] = await api.list();
  expect(link).toMatchObject({ title: "https://blog.example.com/a", status: "unreachable", retry: true });
  await api.retry(link!.id);
  expect(sqlite.prepare("SELECT status FROM task_queue").get()).not.toMatchObject({ status: "done" });
  await kick();
  expect(sqlite.prepare("SELECT status, attempts FROM task_queue").all()).toEqual([{ status: "failed", attempts: 3 }]);
});

test("les contenus analysés hors de l'arbre se rattachent une seule fois, à la demande", async () => {
  const { api, sqlite } = setup(new FakeProvider([], { rateLimitAfter: 0 }));
  sqlite.exec(`INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','B');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('i','s','t','2026-12-01','x','classified');
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('c','i','a','a','fact');`);
  expect(await api.unattached()).toBe(1);
  await Promise.all([api.attach(), api.attach()]);
  expect(sqlite.prepare("SELECT payload FROM task_queue").all()).toEqual([{ payload: '{"itemId":"i","attachOnly":true}' }]);
  expect(await api.unattached()).toBe(0);
});

test("rattrapage : une analyse complète en échec garde sa relance, et chacune repart avec sa charge", async () => {
  const { api, sqlite } = setup(new FakeProvider([], { rateLimitAfter: 0 }));
  sqlite.exec(`INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','B');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('i','s','t','2026-12-01','x','classified');
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('c','i','a','a','fact');
    INSERT INTO task_queue (id, kind, payload, priority, status, attempts, created_at) VALUES
      ('full','classify','{"itemId":"i"}',4,'failed',3,'2026-12-01'),
      ('att','classify','{"itemId":"i","attachOnly":true}',4,'failed',3,'2026-12-01');`);
  await api.attach();
  expect(sqlite.prepare("SELECT count(*) AS n FROM task_queue WHERE id = 'full'").get()).toEqual({ n: 1 });
  expect(sqlite.prepare("SELECT count(*) AS n FROM task_queue WHERE id = 'att'").get()).toEqual({ n: 0 });
});

test("l'heure de reprise donne le jour quand ce n'est pas aujourd'hui", () => {
  const now = new Date(2026, 11, 24, 18, 0);
  expect(resumeLabel(new Date(2026, 11, 24, 21, 5), now)).toBe("à 21:05");
  expect(resumeLabel(new Date(2026, 11, 25, 17, 28), now)).toBe("vendredi 25 décembre à 17:28");
});
