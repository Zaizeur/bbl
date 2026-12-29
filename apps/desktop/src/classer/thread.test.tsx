// @vitest-environment node
import { retireSkill } from "../tree/skill-edit";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { expect, test } from "vitest";
import type { LlmRequest, Provider } from "@bbl/contracts";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import type { Db } from "../queue/task-queue";
import { createClasser } from "./runtime";

const migration = ["001_init", "002_relevance_reason", "003_practice", "006_item_part"]
  .map((n) => readFileSync(new URL(`../../../../packages/contracts/migrations/${n}.sql`, import.meta.url), "utf8")).join("\n");

const URL_X = "https://x.com/ada/status/123";
const POST = "Le cache de prompt réduit le coût quand le début du prompt reste identique.";
const SUITE = "2/ Place les documents stables au début et la question variable à la fin.";
const THREAD = `Ada\n@ada\n${POST} https://exemple.fr/cache\n${SUITE}`;
const OEMBED = { author_name: "Ada", html: `<blockquote><p>${POST} https://t.co/abc</p><a href="${URL_X}">December 3, 2026</a></blockquote>` };

const claim = (quote: string) => ({ text: quote, quote, sort: "fact", product: null });
const output = (slug: string, quotes: string[]) => ({
  summary: "Résumé", typology: "prompting", claims: quotes.map(claim),
  skill: { slug, title: slug, level: "beginner", existing: false }, links: [], relevance: { profile: 3, actionability: 3, why: "Utile." },
});

/** Extracteur scripté : une réponse par appel. */
function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  const answers = [output("cache-de-prompt", [POST]), output("ordre-du-prompt", [POST.slice(0, 30), SUITE])];
  const provider = {
    call: async (req: LlmRequest<unknown>) => req.agent === "extractor"
      ? { ok: true, value: answers.shift(), usage: {} }
      : { ok: false, error: "cli_error", message: "pas de juge" },
  } as unknown as Provider;
  const fetched: string[] = [];
  const classer = createClasser({
    db, provider, settings: () => DEFAULT_SETTINGS, workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
    fetch: async (url) => {
      fetched.push(url);
      return { status: 200, body: JSON.stringify(OEMBED), finalUrl: url };
    },
    parseHtml: (html, url) => new JSDOM(html, { url }).window.document,
  });
  const all = (q: string) => sqlite.prepare(q).all() as Record<string, unknown>[];
  return { all, fetched, db, ...classer };
}

test("le fil collé remplace le post : une entrée, affirmations gardées, les nouvelles ajoutées à la même compétence", async () => {
  const { api, kick, all } = setup();
  expect((await api.submit(URL_X)).message).toContain("Coller le fil complet");
  await kick();
  const [before] = all("SELECT id FROM claim");
  expect(await api.list()).toMatchObject([{ threadUrl: URL_X }]);

  expect(await api.submit(`${URL_X}\n${THREAD}`)).toEqual({ message: "Le fil remplace le post : l'analyse repart.", accepted: true });
  await kick();
  expect(all("SELECT text, status, canonical_url FROM knowledge_item")).toMatchObject([{ text: THREAD, status: "classified", canonical_url: URL_X }]);
  expect(all("SELECT id, quote FROM claim")).toMatchObject([{ id: before!.id, quote: POST }, { quote: SUITE }]);
  expect(all("SELECT s.slug, count(*) AS n FROM skill_claim sc JOIN skill s ON s.id = sc.skill_id GROUP BY s.slug")).toEqual([{ slug: "cache-de-prompt", n: 2 }]);
  expect(all("SELECT count(*) AS n FROM skill")).toEqual([{ n: 1 }]);
  expect(all("SELECT count(*) AS n FROM source")).toEqual([{ n: 1 }]);
  expect(all("SELECT trust_level FROM source")).not.toEqual([{ trust_level: "A" }]);
  expect(all("SELECT rowid FROM knowledge_item_fts WHERE knowledge_item_fts MATCH 'variable'")).toHaveLength(1);
  // Le même fil recollé ne relance rien.
  expect((await api.submit(`${URL_X}\n${THREAD}`)).message).toContain("déjà dans ta bibliothèque");
});

test("un texte qui ne contient pas le post est refusé, rien n'est écrasé", async () => {
  const { api, kick, all } = setup();
  await api.submit(URL_X);
  await kick();
  const r = await api.submit(`${URL_X}\nUn tout autre fil, qui parle de recettes de cuisine et de jardinage.`);
  expect(r).toMatchObject({ accepted: false, message: expect.stringContaining("ne contient pas le post") });
  expect(all("SELECT count(*) AS n FROM knowledge_item WHERE text LIKE '%cache%'")).toEqual([{ n: 1 }]);
});

test("coller lien puis fil sur un post jamais importé continue de fonctionner", async () => {
  const { api, all } = setup();
  expect((await api.submit(`${URL_X}\n${THREAD}`)).accepted).toBe(true);
  expect(all("SELECT text FROM knowledge_item")).toEqual([{ text: THREAD }]);
});

test("pas de remplacement pendant l'analyse ; ensuite une seule tâche par contenu", async () => {
  const { api, kick, all } = setup();
  await api.submit(URL_X);
  expect((await api.submit(`${URL_X}\n${THREAD}`)).message).toContain("en cours d'analyse");
  await kick();
  await api.submit(`${URL_X}\n${THREAD}`);
  await kick();
  expect(all("SELECT count(*) AS n FROM task_queue")).toEqual([{ n: 1 }]);
});

test("un fil collé pendant que le Juge reste dû ne remet pas dans l'arbre ce que l'utilisateur en a retiré", async () => {
  const { api, kick, all, db } = setup();
  await api.submit(URL_X);
  await kick();
  const [old] = all("SELECT id FROM claim");
  await db.run("UPDATE task_queue SET status = 'failed' WHERE kind = 'classify'", []);
  await retireSkill(db, all("SELECT id FROM skill")[0]!.id as string);
  await api.submit(`${URL_X}\n${THREAD}`);
  await kick();
  expect(all("SELECT id FROM claim WHERE id NOT IN (SELECT claim_id FROM skill_claim)")).toEqual([old]);
  expect(all("SELECT count(*) AS n FROM skill_claim")).toEqual([{ n: 1 }]);
});

const READER = "https://threadreaderapp.com/thread/123.html";

test("lien Thread Reader seul : rien n'est lu ni créé, le message dit quoi coller", async () => {
  const { api, all, fetched } = setup();
  expect(await api.submit(READER)).toMatchObject({ accepted: false, message: expect.stringContaining("copie le texte du fil") });
  expect(fetched).toEqual([]);
  expect(all("SELECT id FROM knowledge_item")).toEqual([]);
});

test("lien Thread Reader et fil sur un post déjà importé : la même entrée est remplacée", async () => {
  const { api, kick, all } = setup();
  await api.submit(URL_X);
  await kick();
  expect((await api.submit(`${READER}\n${THREAD}`)).message).toContain("Le fil remplace le post");
  await kick();
  expect(all("SELECT canonical_url, text FROM knowledge_item")).toEqual([{ canonical_url: URL_X, text: THREAD }]);
});

test("fil importé par Thread Reader, puis lien du post sur X : pas de doublon, aucune lecture", async () => {
  const { api, all, fetched } = setup();
  expect((await api.submit(`${READER}\n${THREAD}`)).accepted).toBe(true);
  expect((await api.submit(URL_X)).message).toContain("déjà dans ta bibliothèque");
  expect((await api.submit(READER)).message).toContain("déjà dans ta bibliothèque");
  expect(fetched).toEqual([]);
  expect(all("SELECT canonical_url FROM knowledge_item")).toEqual([{ canonical_url: "https://x.com/i/status/123" }]);
});
