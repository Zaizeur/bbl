// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { expect, test, vi } from "vitest";
import type { LlmImage } from "@bbl/contracts";
import { FakeProvider } from "@bbl/demo";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import type { Db } from "../queue/task-queue";
import { createClasser, toInput, resumeLabel } from "./runtime";

const migration = ["001_init", "002_relevance_reason", "006_item_part"]
  .map((n) => readFileSync(new URL(`../../../../packages/contracts/migrations/${n}.sql`, import.meta.url), "utf8")).join("\n");
const TEXT = "Le cache de prompt réduit le coût des appels répétés quand le début du prompt reste identique d'un appel à l'autre. "
  + "Il faut placer les instructions et les documents stables au début, puis la question variable à la fin du message envoyé.";

function setup(provider = new FakeProvider(), readImage?: (file: Blob) => Promise<LlmImage[]>) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  const classer = createClasser({
    db, provider, readImage, settings: () => DEFAULT_SETTINGS, workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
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

test("plusieurs liens, un par ligne, sont importés un par un", async () => {
  const { api, sqlite } = setup();
  const X = "https://x.com/karpathy/status/1";
  expect(await api.submit(`${X}\nhttps://blog.example.com/a\n\nhttps://blog.example.com/b`)).toMatchObject({ accepted: true, message: expect.stringContaining("3 liens envoyés") });
  expect(sqlite.prepare("SELECT json_extract(payload, '$.url') AS url FROM task_queue").all().map((r) => r.url))
    .toEqual([X, "https://blog.example.com/a", "https://blog.example.com/b"]);
  // Jamais le second lien pris pour le texte du post.
  expect(sqlite.prepare("SELECT count(*) AS n FROM knowledge_item").get()).toEqual({ n: 0 });
  // Le même lien collé deux fois n'en fait qu'un ; les espaces autour ne comptent pas.
  await api.submit(`${X}\n${X} `);
  expect(sqlite.prepare("SELECT count(*) AS n FROM knowledge_item").get()).toEqual({ n: 0 });
  expect(await api.submit("https://blog.example.com/c\nhttps://youtu.be/abc")).toMatchObject({ accepted: false, message: expect.stringContaining("https://youtu.be/abc : ") });
  expect(await api.submit(" \n ")).toMatchObject({ accepted: false });
});

test("un import prévient les écrans tout de suite, sans attendre la fin de l'analyse", async () => {
  const provider = new FakeProvider();
  provider.call = () => new Promise(() => {});
  const { api } = setup(provider);
  let listed: unknown[] = [];
  api.subscribe(() => void api.list().then((rows) => (listed = rows)));
  await api.submit(TEXT);
  await new Promise((r) => setTimeout(r, 50));
  expect(listed).toHaveLength(1);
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

const IMAGE: LlmImage = { mediaType: "image/png", data: "aGk=" };
const lecture = (texte: string) => new FakeProvider([{ agent: "extractor", promptVersion: "transcribe@1", input: "Transcris cette capture.", output: { titre: "Cache de prompt", texte } }]);

test("une capture est transcrite puis importée comme un texte anonyme, et ses images sont effacées", async () => {
  const provider = lecture(TEXT);
  const call = vi.spyOn(provider, "call");
  const { api, kick, sqlite } = setup(provider, async () => [IMAGE]);
  expect((await api.submitImage("page.png", new Blob())).accepted).toBe(true);
  await kick();
  expect(call.mock.calls[0]![0].images).toEqual([IMAGE]);
  expect(sqlite.prepare("SELECT title, text, canonical_url FROM knowledge_item").all()).toEqual([{ title: "Cache de prompt", text: TEXT, canonical_url: null }]);
  expect(sqlite.prepare("SELECT trust_level, domain, product FROM source").all()).toEqual([{ trust_level: "C", domain: null, product: null }]);
  expect(sqlite.prepare("SELECT kind FROM task_queue").all()).toEqual([{ kind: "classify" }]);
});

test("une image sans texte reste listée en échec, et se relance", async () => {
  const { api, kick, sqlite } = setup(lecture(""), async () => [IMAGE]);
  await api.submitImage("photo.png", new Blob());
  await kick();
  const [row] = await api.list();
  expect(row).toMatchObject({ title: "photo.png", status: "unreadable", retry: true });
  expect(api.notice()).toContain("Aucun texte lisible");
  await api.retry(row!.id);
  await kick();
  expect(sqlite.prepare("SELECT kind, status, attempts FROM task_queue").all()).toEqual([{ kind: "transcribe", status: "failed", attempts: 3 }]);
  await api.remove(row!.id);
  expect(await api.list()).toEqual([]);
});

test("un fichier qui n'est pas une image est refusé sans rien mettre en file", async () => {
  const { api, sqlite } = setup(new FakeProvider(), async () => { throw new Error("Ce fichier n'est pas une image lisible."); });
  expect(await api.submitImage("a.txt", new Blob())).toMatchObject({ accepted: false });
  expect(sqlite.prepare("SELECT COUNT(*) AS n FROM task_queue").get()).toEqual({ n: 0 });
});

test("page relue : rien sans changement, puis l'analyse repart sur la page modifiée", async () => {
  let body = `<html><body><article><h1>Cache</h1><p>${TEXT}</p></article></body></html>`;
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  const { api, kick } = createClasser({
    db, provider: new FakeProvider(), settings: () => DEFAULT_SETTINGS, workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
    fetch: async (url) => ({ status: 200, body, finalUrl: url }),
    parseHtml: (html, url) => new JSDOM(html, { url }).window.document,
  });
  await api.submit("https://blog.example.com/cache");
  await kick();
  // Analyse en échec (faux fournisseur vide) : la page ne se relit pas, puis elle est marquée analysée.
  expect((await api.list())[0]).not.toHaveProperty("pageUrl");
  sqlite.exec("UPDATE knowledge_item SET status = 'classified'; DELETE FROM task_queue");
  const [row] = await api.list();
  expect(row!.pageUrl).toBe("https://blog.example.com/cache");
  expect(await api.refresh(row!.pageUrl!)).toEqual({ message: "La page n'a pas changé.", accepted: true });
  expect(sqlite.prepare("SELECT count(*) AS n FROM task_queue").get()).toEqual({ n: 0 });
  body = body.replace("</article>", "<p>Depuis peu, le cache reste actif une heure entière.</p></article>");
  expect((await api.refresh(row!.pageUrl!)).message).toContain("La page a changé");
  expect(sqlite.prepare("SELECT kind FROM task_queue").all()).toEqual([{ kind: "classify" }]);
});

test("un contenu long est lu en plusieurs fois, puis sa suite à la demande", async () => {
  const provider = new FakeProvider();
  let calls = 0;
  provider.call = (async (req: { agent: string; input: string }) => {
    if (req.agent !== "extractor") throw new Error("inattendu");
    calls++;
    const quote = /Le réglage numéro \d+ vaut \d+ jetons\./.exec(req.input.slice(req.input.lastIndexOf("Auteur :")))![0];
    return { ok: true, attempts: 1, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: 0 }, value: {
      summary: "Résumé", claims: [{ quote, text: quote, sort: "fact", product: null }], typology: "agents_tools", links: [],
      skill: { existing: false, slug: "reglages", title: "Réglages", level: "beginner" }, relevance: { profile: 3, actionability: 3, why: "Utile" } } };
  }) as never;
  const { api, kick, sqlite } = setup(provider);
  for (const m of ["003_practice", "005_skill_link_refused"]) sqlite.exec(readFileSync(new URL(`../../../../packages/contracts/migrations/${m}.sql`, import.meta.url), "utf8"));
  const text = Array.from({ length: 550 }, (_, n) => `Le réglage numéro ${n} vaut ${n * 3} jetons. ${"Suite du paragraphe sans intérêt. ".repeat(16)}`).join("\n\n");
  expect((await api.submit(text)).message).toBe("Importé : ce contenu est long, Claude va le lire en 10 fois.");
  await kick();
  expect(calls).toBe(10);
  const [row] = await api.list();
  expect(row).toMatchObject({ status: "classified", retry: false, reading: { done: 10, busy: false, from: expect.any(String) } });
  const left = row!.reading!.left;
  expect(left).toBeGreaterThan(0);
  await Promise.all([api.readMore(row!.id), api.readMore(row!.id)]);
  await kick();
  expect(calls).toBe(10 + left);
  expect(await api.list()).toMatchObject([{ reading: { percent: 100, left: 0 } }]);
  expect(sqlite.prepare("SELECT count(*) AS n FROM claim").get()).toEqual({ n: 10 + left });
  await api.remove(row!.id);
  expect(sqlite.prepare("SELECT count(*) AS n FROM item_part").get()).toEqual({ n: 0 });
});
