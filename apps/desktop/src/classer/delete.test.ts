// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { arbitrate, sqlImportRepo } from "@bbl/import";
import { expect, test } from "vitest";
import type { Db } from "../queue/task-queue";
import { deleteImport } from "./delete";

const migrations = ["001_init", "002_relevance_reason", "003_practice", "006_item_part"]
  .map((n) => readFileSync(new URL(`../../../../packages/contracts/migrations/${n}.sql`, import.meta.url), "utf8")).join("\n");

async function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migrations);
  sqlite.exec("PRAGMA foreign_keys = ON");
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  const repo = sqlImportRepo(db);
  for (const n of [1, 2]) {
    await repo.insertSource({ id: `s${n}`, kind: "manual", url: null, domain: `d${n}.com`, product: null, trustLevel: "B", userTrusted: false });
    await repo.insertItem({ id: `k${n}`, sourceId: `s${n}`, canonicalUrl: `https://d${n}.com/a`, title: `Titre ${n}`, author: null, publishedAt: null,
      importedAt: "2026-12-24T10:00:00Z", text: `texte unique${n}`, summary: null, typology: null, simhash: null, score: null, relevanceReason: null, status: "classified" });
  }
  // k1 : c1 (seule dans « vide », partagée dans « reste ») et c3 ; k2 remplace « ancienne » (k1 garde c2, contestée par k2).
  sqlite.exec(`
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES
      ('new','k2','n','n','fact','current'), ('old','k1','o','o','fact','obsolete'), ('other','k1','p','p','fact','contested'), ('rival','k2','r','r','fact','contested');
    UPDATE claim SET superseded_by = 'new' WHERE id = 'old';
    INSERT INTO claim_event (id, claim_id, old_status, new_status, cause, at) VALUES ('e1','old','current','obsolete','source','2026-12-24T10:00:00Z');
    INSERT INTO claim_relation (from_id, to_id, type) VALUES ('new','old','replaces'), ('rival','other','contradicts');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('vide','vide','Vide','cost_perf','beginner'), ('reste','reste','Reste','cost_perf','beginner'), ('apprise','apprise','Apprise','cost_perf','beginner');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('vide','new'), ('reste','new'), ('reste','old'), ('apprise','rival');
    INSERT INTO mastery (skill_id, started_at) VALUES ('apprise','2026-12-24T10:00:00Z');
    INSERT INTO task_queue (id, kind, payload, priority, status, created_at) VALUES ('t1','classify','{"itemId":"k2"}',4,'failed','x');
  `);
  let n = 0;
  const deps = { newId: () => `n${++n}`, now: () => "2026-12-24T11:00:00Z", emit: () => {} };
  const all = (q: string) => sqlite.prepare(q).all().map((r) => Object.values(r).join(" "));
  return { sqlite, db, deps, all };
}

test("supprimer un contenu rétablit ce qu'il remplaçait et retire la compétence restée vide", async () => {
  const { db, deps, all } = await setup();
  await deleteImport(db, "k2", deps);
  expect(all("SELECT id FROM knowledge_item")).toEqual(["k1"]);
  expect(all("SELECT id FROM source")).toEqual(["s1"]);
  expect(all("SELECT id, status, superseded_by IS NULL FROM claim ORDER BY id")).toEqual(["old current 1", "other current 1"]);
  // « apprise » est vide mais commencée : elle reste.
  expect(all("SELECT id FROM skill ORDER BY id")).toEqual(["apprise", "reste"]);
  expect(all("SELECT id FROM task_queue")).toEqual([]);
  expect(all("SELECT rowid FROM knowledge_item_fts WHERE knowledge_item_fts MATCH 'unique2'")).toEqual([]);
  expect(all("SELECT title FROM knowledge_item_fts WHERE knowledge_item_fts MATCH 'unique1'")).toEqual(["Titre 1"]);
});

test("refusé pendant l'analyse ; un lien abandonné disparaît avec ses tâches en échec", async () => {
  const { sqlite, db, deps, all } = await setup();
  sqlite.exec("UPDATE task_queue SET status = 'running'");
  await expect(deleteImport(db, "k2", deps)).rejects.toThrow("Claude analyse");
  expect(all("SELECT id FROM knowledge_item")).toHaveLength(2);
  sqlite.exec(`INSERT INTO task_queue (id, kind, payload, priority, status, created_at) VALUES
    ('l1','import','{"url":"https://x.test/a"}',4,'failed','x'), ('l2','import','{"url":"https://x.test/a"}',4,'failed','y')`);
  await deleteImport(db, "l2", deps);
  expect(all("SELECT id FROM task_queue")).toEqual(["t1"]);
});

test("supprimer le contenu qui avait gagné un arbitrage rend l'affirmation écartée, sauf si un autre contenu la contredit", async () => {
  const { sqlite, db, deps, all } = await setup();
  sqlite.exec("DELETE FROM claim_relation; INSERT INTO claim_relation (from_id, to_id, type) VALUES ('other','rival','contradicts')");
  await arbitrate(db, "rival", "other", "keep_old", deps);
  expect(all("SELECT status FROM claim WHERE id = 'other'")).toEqual(["rejected"]);
  await deleteImport(db, "k2", deps);
  expect(all("SELECT status FROM claim WHERE id = 'other'")).toEqual(["current"]);

  const b = await setup();
  b.sqlite.exec(`DELETE FROM claim_relation; INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('tiers','k1','t','t','fact');
    INSERT INTO claim_relation (from_id, to_id, type) VALUES ('other','rival','contradicts'), ('other','tiers','contradicts')`);
  await arbitrate(b.db, "rival", "other", "keep_old", b.deps);
  await deleteImport(b.db, "k2", b.deps);
  expect(b.all("SELECT status FROM claim WHERE id = 'other'")).toEqual(["rejected"]);

  // Ce qui redit l'affirmation écartée revient avec elle.
  const c = await setup();
  c.sqlite.exec(`DELETE FROM claim_relation; INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('echo','k1','e','e','fact');
    INSERT INTO claim_relation (from_id, to_id, type, evidence) VALUES ('other','rival','contradicts',NULL), ('echo','other','refines','[même] x')`);
  await arbitrate(c.db, "rival", "other", "keep_old", c.deps);
  expect(c.all("SELECT status FROM claim WHERE id = 'echo'")).toEqual(["rejected"]);
  await deleteImport(c.db, "k2", c.deps);
  expect(c.all("SELECT status FROM claim WHERE id IN ('other','echo')")).toEqual(["current", "current"]);

  // Un rival lui-même écarté n'avait rien gagné : le choix de la personne reste.
  const e = await setup();
  e.sqlite.exec(`DELETE FROM claim_relation; INSERT INTO claim_relation (from_id, to_id, type) VALUES ('other','rival','contradicts');
    UPDATE claim SET status = 'rejected' WHERE id IN ('other','rival')`);
  await deleteImport(e.db, "k2", e.deps);
  expect(e.all("SELECT status FROM claim WHERE id = 'other'")).toEqual(["rejected"]);
});

test("ce qu'une page officielle a démenti le reste quand son contradicteur est supprimé", async () => {
  const proof = { url: "https://claude.com/pricing", quote: "included in the Pro plan" };
  for (const [choice, status] of [["keep_old", "rejected"], ["adopt_new", "obsolete"]] as const) {
    const { sqlite, db, deps, all } = await setup();
    // « other » (k1) perd contre « rival » (k2), comme nouvelle puis comme ancienne affirmation.
    const [from, to] = choice === "keep_old" ? ["other", "rival"] : ["rival", "other"];
    sqlite.exec(`DELETE FROM claim_relation; INSERT INTO claim_relation (from_id, to_id, type) VALUES ('${from}','${to}','contradicts')`);
    await arbitrate(db, to!, from!, choice, deps, proof);
    expect(all("SELECT status FROM claim WHERE id = 'other'")).toEqual([status]);
    await deleteImport(db, "k2", deps);
    expect(all("SELECT status, superseded_by IS NULL FROM claim WHERE id = 'other'")).toEqual([`${status} 1`]);
  }
});
