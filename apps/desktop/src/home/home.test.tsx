import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { Db } from "../queue/task-queue";
import { createReviews } from "../review/review";
import { HomeView, loadHome } from "./HomeView";

afterEach(cleanup);

const migration = ["001_init", "002_relevance_reason", "006_item_part"]
  .map((n) => readFileSync(`${__dirname}/../../../../packages/contracts/migrations/${n}.sql`, "utf8")).join("\n");

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  return { sqlite, db };
}

test("base vide : aucune alerte tirée de l'arbre de démonstration", async () => {
  expect(await loadHome(setup().db)).toEqual({ alerts: [], imports: [], steps: [], hasSkills: false });
});

test("montre les compétences contestées, le panneau de révision et les imports", async () => {
  const { sqlite, db } = setup();
  sqlite.exec(`INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','C');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('i','s','Un article','2026-12-23T10:00:00Z','x');
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES ('c','i','t','q','fact','contested');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('a','a','Cache de prompt','cost_perf','beginner'), ('b','b','Sous-agents','agents_tools','beginner');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('a','c');
    INSERT INTO mastery (skill_id, quiz_passed_at, project_validated_at) VALUES ('b','2026-12-01T00:00:00Z','2026-12-02T00:00:00Z');`);
  const now = new Date("2026-12-23T12:00:00Z");
  render(<HomeView load={() => loadHome(db, now)} reviews={createReviews(async () => db, () => now)} />);
  expect(await screen.findByText("Cache de prompt")).toBeTruthy();
  expect(await screen.findByText("Rien à réviser pour l’instant.")).toBeTruthy();
  expect(screen.getByText("Un article")).toBeTruthy();
});
