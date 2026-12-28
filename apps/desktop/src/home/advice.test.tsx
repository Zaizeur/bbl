import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Db } from "../queue/task-queue";
import { createReviews } from "../review/review";
import { pathTo } from "../tree/path";
import { loadTree } from "../tree/tree-data";
import { TreeView } from "../tree/TreeView";
import { HomeView, loadHome } from "./HomeView";

afterEach(cleanup);

const dir = `${__dirname}/../../../../packages/contracts/migrations`;
const migrations = readdirSync(dir).sort().map((f) => readFileSync(`${dir}/${f}`, "utf8")).join("\n");
const now = new Date("2026-12-28T12:00:00Z");
const question = JSON.stringify({
  id: "q1", kind: "short", level: "apply", question: "Pourquoi ?", material: null,
  explanation: "Voilà.", example: "Ceci.", expected: "Parce que.", criteria: ["la raison"],
  support: [{ text: "t", claimIds: ["c-a"], quote: null }],
});

/** Chaque compétence a une affirmation, venue d'un contenu au score donné. */
function setup(skills: { id: string; score?: number; typology?: string; status?: string }[], edges: [string, string][] = []) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migrations);
  sqlite.exec("INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','C')");
  for (const { id, score = 0.5, typology = "prompting", status = "current" } of skills) {
    sqlite.exec(`INSERT INTO knowledge_item (id, source_id, title, imported_at, text, score) VALUES ('i-${id}','s','Source ${id}','2026-12-01T00:00:00Z','x',${score});
      INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES ('c-${id}','i-${id}','t','q','fact','${status}');
      INSERT INTO skill (id, slug, title, typology, level) VALUES ('${id}','${id}','Compétence ${id}','${typology}','beginner');
      INSERT INTO skill_claim (skill_id, claim_id) VALUES ('${id}','c-${id}');`);
  }
  for (const [from, to] of edges) sqlite.exec(`INSERT INTO skill_edge VALUES ('${from}','${to}','prerequisite')`);
  const db: Db = { all: async (q, p) => sqlite.prepare(q).all(...p) as never, run: async (q, p) => void sqlite.prepare(q).run(...p) };
  return { sqlite, db };
}

const steps = async (db: Db) => (await loadHome(db, now)).steps.map((s) => `${s.kind} ${s.skill.id}`);
const acquire = "INSERT INTO mastery (skill_id, started_at, quiz_passed_at, project_validated_at) VALUES ('a','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z','2026-12-02T00:00:00Z')";

test("ne propose de commencer que ce dont les prérequis sont acquis, le plus pertinent d'abord", async () => {
  const { sqlite, db } = setup([{ id: "a", score: 0.2 }, { id: "b", score: 0.9 }, { id: "c", score: 0.4 }], [["a", "b"]]);
  expect(await steps(db)).toEqual(["start c", "start a"]);
  sqlite.exec(acquire);
  expect(await steps(db)).toEqual(["start b", "start c"]);
  expect((await loadHome(db, now)).steps[0]!.reason).toBe("Ses prérequis sont acquis, et c'est la plus pertinente pour ton profil.");
});

test("les centres d'intérêt du profil passent avant le score", async () => {
  const { sqlite, db } = setup([{ id: "a", score: 0.9 }, { id: "b", score: 0.3, typology: "cost_perf" }]);
  sqlite.exec(`INSERT INTO user_profile (id, typologies) VALUES (1, '["cost_perf"]')`);
  expect(await steps(db)).toEqual(["start b", "start a"]);
});

test("finir puis réviser passent avant commencer, trois étapes au plus", async () => {
  const { sqlite, db } = setup([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }]);
  sqlite.exec(acquire);
  sqlite.exec(`INSERT INTO mastery (skill_id, started_at, quiz_passed_at) VALUES ('b','2026-12-20T00:00:00Z','2026-12-21T00:00:00Z');
    INSERT INTO review_card (id, skill_id, question, stability, difficulty, due_at) VALUES ('k','a','${question}',1,5,'2026-12-20T00:00:00Z')`);
  const got = (await loadHome(db, now)).steps;
  expect(got.map((s) => `${s.kind} ${s.skill.id}`)).toEqual(["finish b", "review a", "start c"]);
  expect(got[0]!.reason).toBe("Quiz réussi : il reste le projet à valider.");
  expect(got[1]!.reason).toBe("1 question à revoir avant de l'oublier : voir « Révisions dues ».");
});

test("un prérequis obsolète, sans source sûre ou remplacé ne bloque pas et n'est pas proposé", async () => {
  const { sqlite, db } = setup([{ id: "a", status: "obsolete" }, { id: "b" }, { id: "c", status: "contested" }, { id: "d" }, { id: "e" }], [["a", "b"], ["c", "b"], ["d", "b"]]);
  sqlite.exec("INSERT INTO skill_edge VALUES ('e','d','replaces')");
  expect((await steps(db)).sort()).toEqual(["start b", "start e"]);
});

test("le chemin vient dans l'ordre d'apprentissage, sans l'acquis, même avec une boucle", async () => {
  const { sqlite, db } = setup([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], [["c", "d"], ["b", "c"], ["a", "b"], ["d", "a"]]);
  const ids = async () => pathTo(await loadTree(db, now), "d").map((s) => s.id);
  expect(await ids()).toEqual(["a", "b", "c"]);
  sqlite.exec(acquire);
  expect(await ids()).toEqual(["b", "c"]);
});

test("un maillon sans cours possible ne fait pas oublier ce qu'il demandait", async () => {
  const { db } = setup([{ id: "a" }, { id: "b", status: "obsolete" }, { id: "c" }], [["a", "b"], ["b", "c"]]);
  expect(await steps(db)).toEqual(["start a"]);
  expect(pathTo(await loadTree(db, now), "c").map((s) => s.id)).toEqual(["a"]);
});

test("l'Accueil ouvre le cours conseillé, et la fiche de l'arbre montre le chemin", async () => {
  const { db } = setup([{ id: "a" }, { id: "b" }, { id: "c" }], [["a", "b"], ["b", "c"]]);
  const open = vi.fn();
  render(<HomeView load={() => loadHome(db, now)} reviews={createReviews(async () => db, () => now)} onOpenCourse={open} />);
  fireEvent.click(await screen.findByRole("button", { name: "Ouvrir le cours : Compétence a" }));
  expect(open).toHaveBeenCalledWith("a");
  cleanup();
  render(<TreeView load={() => loadTree(db, now)} Graph={() => null} />);
  fireEvent.click(await screen.findByRole("button", { name: /Compétence c/ }));
  const list = screen.getByRole("list", { name: "Chemin de prérequis" });
  expect([...list.querySelectorAll("button")].map((b) => b.textContent!.replace(/^.*?Compétence/, "Compétence"))).toEqual(["Compétence a", "Compétence b"]);
});
