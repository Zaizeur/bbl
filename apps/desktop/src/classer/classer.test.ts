// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { JSDOM } from "jsdom";
import { expect, test } from "vitest";
import { buildExtractorInput, EXTRACTOR_PROMPT_VERSION, trustSource } from "@bbl/import";
import { FakeProvider, TYPOLOGIES } from "@bbl/demo";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import { TaskQueue, type Db } from "../queue/task-queue";
import { loadTree } from "../tree/tree-data";
import { importAndQueue, listImports, registerClasser, syncProfile, type ClasserDeps } from "./classer";

const migration = ["001_init", "002_relevance_reason", "006_item_part"]
  .map((n) => readFileSync(new URL(`../../../../packages/contracts/migrations/${n}.sql`, import.meta.url), "utf8")).join("\n");
const URL_OK = "https://blog.example.com/cache";
const SENTENCES = [
  "Le cache de prompt réduit le coût des appels répétés quand le début du prompt reste identique d'un appel à l'autre.",
  "Il faut placer les instructions et les documents stables au début, puis la question variable à la fin du message.",
  "Une lecture en cache coûte environ dix fois moins cher qu'un jeton d'entrée normal selon la documentation.",
];
const PAGE = `<html><head><title>Le cache de prompt</title></head><body><article><h1>Le cache de prompt</h1>${SENTENCES.map((s) => `<p>${s}</p>`).join("")}</article></body></html>`;
const OUTPUT = {
  summary: "Le cache de prompt rend moins chers les appels qui partagent le même début.",
  claims: [{ text: "Le cache de prompt réduit le coût quand le début du prompt est identique.", quote: SENTENCES[0]!.slice(0, 80), sort: "fact", product: "Claude" }],
  typology: "cost_perf",
  skill: { existing: false, slug: "cache-de-prompt", title: "Cache de prompt", level: "intermediate" },
  links: [],
  relevance: { profile: 4, actionability: 5, why: "Tu veux réduire ta consommation." },
};

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  const provider = new FakeProvider();
  let n = 0;
  const events: string[] = [];
  const queue = new TaskQueue(db, () => {}, { newId: () => `t${++n}` });
  const deps: ClasserDeps = {
    db, queue, provider,
    fetch: async (url) => {
      if (url !== URL_OK) throw new Error("hors ligne");
      return { status: 200, body: PAGE, finalUrl: url };
    },
    parseHtml: (html, url) => new JSDOM(html, { url }).window.document,
    extractPdf: async () => null,
    settings: () => DEFAULT_SETTINGS,
    newId: () => `id${++n}`, now: () => "2026-12-23T11:00:00.000Z", emit: (name) => events.push(name),
  };
  registerClasser(deps);
  return { sqlite, db, deps, queue, provider, events };
}

test("un lien mis en file est téléchargé, importé puis analysé par la chaîne complète", async () => {
  const { sqlite, db, deps, queue, provider, events } = setup();
  await syncProfile(db, { typologies: ["cost_perf"], level: "intermediate", tools: ["Claude Code"], goal: null, language: "fr" });
  // L'entrée exacte de l'Extracteur dépend du texte extrait : on l'enregistre après un import « à blanc ».
  const dry = await importAndQueue({ kind: "url", url: URL_OK }, deps);
  if (dry.status !== "imported") throw new Error(dry.status);
  provider.record({ agent: "extractor", promptVersion: EXTRACTOR_PROMPT_VERSION, output: OUTPUT, input: buildExtractorInput(dry.item, {
    profile: { typologies: ["cost_perf"], level: "intermediate", tools: ["Claude Code"], goal: null }, skills: [],
    typologies: Object.keys(TYPOLOGIES) as [string, ...string[]] }) });
  sqlite.exec("DELETE FROM task_queue; DELETE FROM knowledge_item_fts; DELETE FROM knowledge_item;");

  await queue.enqueue("import", { kind: "url", url: URL_OK });
  expect(await queue.drain()).toBe(2);
  const [row] = await listImports(db);
  expect(row).toMatchObject({ title: "Le cache de prompt", status: "classified", summary: OUTPUT.summary, why: OUTPUT.relevance.why });
  expect(sqlite.prepare("SELECT count(*) AS n FROM claim").get()).toEqual({ n: 1 });
  expect(events).toContain("skill.proposed");
  expect(row!.skill).toBe("Cache de prompt");
  const tree = await loadTree(db);
  expect(tree.demo).toBe(false);
  expect(tree.skills).toMatchObject([{ title: "Cache de prompt", typology: "cost_perf", diode: "grey" }]);
});

test("texte collé : importé tout de suite, analyse en file ; page injoignable : nouvel essai prévu", async () => {
  const { sqlite, deps, queue } = setup();
  const r = await importAndQueue({ kind: "text", text: SENTENCES.join("\n") }, deps);
  expect(r.status).toBe("imported");
  expect(sqlite.prepare("SELECT kind FROM task_queue").all()).toEqual([{ kind: "classify" }]);
  sqlite.exec("DELETE FROM task_queue");
  await queue.enqueue("import", { kind: "url", url: "https://ailleurs.example.com/x" });
  await queue.runNext();
  expect(sqlite.prepare("SELECT status, attempts FROM task_queue").get()).toMatchObject({ status: "queued", attempts: 1 });
});

test("le profil de l'onboarding est recopié et mis à jour dans user_profile", async () => {
  const { sqlite, db } = setup();
  await syncProfile(db, { typologies: ["evals"], level: "beginner", tools: [], goal: "Apprendre", language: "fr" });
  await syncProfile(db, { typologies: ["evals", "security"], level: "advanced", tools: ["Cursor"], goal: null, language: "fr" });
  expect(sqlite.prepare("SELECT typologies, level, tools, goal FROM user_profile").get())
    .toEqual({ typologies: '["evals","security"]', level: "advanced", tools: '["Cursor"]', goal: null });
});

test("la boîte de réception propose de juger fiable une source anonyme, puis de revenir dessus", async () => {
  const { db, deps } = setup();
  await importAndQueue({ kind: "url", url: URL_OK }, deps);
  await importAndQueue({ kind: "text", text: "Un texte collé sans adresse, assez long pour passer. ".repeat(20) }, deps);
  const host = new URL(URL_OK).hostname.replace(/^www\./, "");
  const sources = async () => (await listImports(db)).map((r) => r.source);
  expect(await sources()).toEqual(expect.arrayContaining([{ key: host, trusted: false }, undefined]));
  await trustSource(db, host, "", { newId: deps.newId, now: deps.now, emit: deps.emit });
  expect(await sources()).toContainEqual({ key: host, trusted: true });
});
