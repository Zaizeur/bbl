import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { AgentId, KnowledgeItem, LlmRoute, PRESETS, Skill, computeDiode, type DiodeInput } from "./index";

const mastery = (m: Partial<NonNullable<DiodeInput["mastery"]>>) => ({
  skillId: "s1", startedAt: null, quizPassedAt: null, projectValidatedAt: null, ...m,
});
const T = "2026-12-18T10:00:00Z";

describe("computeDiode", () => {
  test("gris sans activité", () => {
    expect(computeDiode({ mastery: null, claims: [], retrievability: null })).toBe("grey");
  });
  test("bleu en cours, vert si quiz + projet, jaune sous 90 %", () => {
    expect(computeDiode({ mastery: mastery({ quizPassedAt: T }), claims: [], retrievability: null })).toBe("blue");
    const done = mastery({ quizPassedAt: T, projectValidatedAt: T });
    expect(computeDiode({ mastery: done, claims: [], retrievability: 0.95 })).toBe("green");
    expect(computeDiode({ mastery: done, claims: [], retrievability: 0.8 })).toBe("yellow");
  });
  test("rouge si plus de la moitié du poids est obsolète, prioritaire sur orange", () => {
    const claims = [
      { status: "obsolete" as const, weight: 2 },
      { status: "contested" as const, weight: 1 },
    ];
    expect(computeDiode({ mastery: null, claims, retrievability: null })).toBe("red");
  });
  test("orange seulement pour une affirmation clé contestée", () => {
    expect(computeDiode({ mastery: null, claims: [{ status: "contested", weight: 1 }], retrievability: null })).toBe("orange");
    expect(computeDiode({ mastery: null, claims: [{ status: "contested", weight: 0.1 }], retrievability: null })).toBe("grey");
  });
});

test("chaque préréglage couvre les 8 agents", () => {
  for (const preset of Object.values(PRESETS)) {
    expect(Object.keys(preset).sort()).toEqual([...AgentId.options].sort());
  }
});

test("Skill refuse un slug invalide", () => {
  expect(Skill.safeParse({ id: "1", slug: "Bad Slug", title: "x", typology: "t", level: "beginner", summary: null }).success).toBe(false);
});

test("la migration 001 s'applique sur une base vide", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/001_init.sql", import.meta.url), "utf8"));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => (r as { name: string }).name);
  for (const t of ["source", "knowledge_item", "claim", "skill", "mastery", "llm_call", "task_queue"]) expect(tables).toContain(t);
});

test("la migration 002 garde les contenus existants, et la ligne suit le contrat Zod", () => {
  const db = new DatabaseSync(":memory:");
  const sql = (f: string) => readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8");
  db.exec(sql("001_init"));
  db.exec(`INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','C');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('i','s','t','${T}','x');`);
  db.exec(sql("002_relevance_reason"));
  const row = db.prepare("SELECT * FROM knowledge_item").get() as Record<string, unknown>;
  const camel = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_(.)/g, (_, c: string) => c.toUpperCase()), v]));
  expect(KnowledgeItem.strict().parse(camel)).toMatchObject({ id: "i", relevanceReason: null });
});

test("les efforts xhigh et max sont permis, un effort inconnu est refusé", () => {
  for (const effort of ["xhigh", "max"]) expect(LlmRoute.safeParse({ model: "opus", effort, enabled: true }).success).toBe(true);
  expect(LlmRoute.safeParse({ model: "opus", effort: "ultra", enabled: true }).success).toBe(false);
});

test("la migration 003 s'applique après les autres et refuse un projet sans compétence", () => {
  const db = new DatabaseSync(":memory:");
  for (const f of ["001_init", "002_relevance_reason", "003_practice"]) db.exec(readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8"));
  const insert = "INSERT INTO practice_project (id, skill_id, project, prompt_version, model, created_at) VALUES ('p', 's', '{}', 'v', 'm', 't')";
  expect(() => db.exec(insert)).toThrow(/FOREIGN KEY/);
  db.exec(`INSERT INTO skill (id, slug, title, typology, level) VALUES ('s','s','S','x','beginner'); ${insert}`);
  expect(db.prepare("SELECT stale, testbed FROM practice_project").get()).toMatchObject({ stale: 0, testbed: null });
});

test("la migration 004 s'applique après les autres et garde une valeur par réglage", () => {
  const db = new DatabaseSync(":memory:");
  for (const f of ["001_init", "002_relevance_reason", "003_practice", "004_app_setting"]) db.exec(readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8"));
  const insert = "INSERT INTO app_setting (key, value) VALUES ('k', 'v')";
  db.exec(insert);
  expect(() => db.exec(insert)).toThrow(/UNIQUE/);
});

test("la migration 005 garde un refus par paire et l'efface avec sa compétence", () => {
  const db = new DatabaseSync(":memory:");
  for (const f of ["001_init", "002_relevance_reason", "003_practice", "004_app_setting", "005_skill_link_refused"]) db.exec(readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8"));
  db.exec("PRAGMA foreign_keys = ON; INSERT INTO skill (id, slug, title, typology, level) VALUES ('a','a','A','x','beginner'), ('b','b','B','x','beginner')");
  const refuse = (a: string, b: string) => db.exec(`INSERT INTO skill_link_refused VALUES ('${a}','${b}','2026-12-28')`);
  refuse("a", "b");
  expect(() => refuse("a", "b")).toThrow(/UNIQUE/);
  expect(() => refuse("b", "a")).toThrow(/CHECK/);
  db.exec("DELETE FROM skill WHERE id = 'b'");
  expect(db.prepare("SELECT count(*) AS n FROM skill_link_refused").get()).toEqual({ n: 0 });
});

test("la migration 006 garde une ligne par partie lue et l'efface avec son contenu", () => {
  const db = new DatabaseSync(":memory:");
  for (const f of ["001_init", "002_relevance_reason", "003_practice", "004_app_setting", "005_skill_link_refused", "006_item_part"]) db.exec(readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8"));
  db.exec(`PRAGMA foreign_keys = ON; INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','C');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('i','s','T','2026-12-29','long')`);
  const part = (start: number, end: number, state = "read") => db.exec(`INSERT INTO item_part VALUES ('i', ${start}, ${end}, '${state}', NULL)`);
  part(0, 10);
  part(10, 20, "failed");
  expect(() => part(0, 5)).toThrow(/UNIQUE/);
  expect(() => part(30, 30)).toThrow(/CHECK/);
  expect(() => part(20, 30, "peut-être")).toThrow(/CHECK/);
  db.exec("DELETE FROM knowledge_item WHERE id = 'i'");
  expect(db.prepare("SELECT count(*) AS n FROM item_part").get()).toEqual({ n: 0 });
});
