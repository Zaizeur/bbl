import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { DEMO_SKILLS, seedDemo } from "@bbl/demo";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Db } from "../queue/task-queue";
import { buildGraph } from "./layout";
import { demoTree, loadTree } from "./tree-data";
import { TreeView } from "./TreeView";

afterEach(cleanup);

const migration = (name: string) => readFileSync(join(__dirname, "../../../../packages/contracts/migrations", name), "utf8");

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration("001_init.sql"));
  sqlite.exec(migration("002_relevance_reason.sql"));
  const db: Db = {
    all: async <T,>(sql: string, params: (string | number | null)[]) => sqlite.prepare(sql).all(...params) as T[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...params),
  };
  return { sqlite, db };
}

test("une base sans compétence donne l’arbre de démonstration, sans rien écrire", async () => {
  const { sqlite, db } = database();
  const tree = await loadTree(db);
  expect(tree.demo).toBe(true);
  expect(tree.skills).toHaveLength(DEMO_SKILLS.length);
  expect(sqlite.prepare("SELECT count(*) AS n FROM skill").get()).toEqual({ n: 0 });
});

test("calcule la diode de chaque compétence de la base", async () => {
  const { sqlite, db } = database();
  seedDemo({ run: (sql, params) => void sqlite.prepare(sql).run(...params) });
  // Sans carte FSRS, les « à réviser » du jeu de démo restent vertes ; une carte échue les fait passer au jaune.
  sqlite.prepare("INSERT INTO review_card (id, skill_id, question, stability, difficulty, due_at) VALUES ('c1','skill-choix-du-modele','?',1,1,'2026-12-01T00:00:00Z')").run();
  const tree = await loadTree(db, new Date("2026-12-02T00:00:00Z"));
  expect(tree.demo).toBe(false);
  const diode = new Map(tree.skills.map((s) => [s.id, s.diode]));
  for (const [slug, , , expected] of DEMO_SKILLS) {
    const want = expected === "yellow" && slug !== "choix-du-modele" ? "green" : expected;
    expect([slug, diode.get(`skill-${slug}`)]).toEqual([slug, want]);
  }
  expect(tree.edges.length).toBeGreaterThan(0);
});

test("la mise en page est déterministe et donne une position à chaque nœud", () => {
  const positions = () => buildGraph(demoTree()).mapNodes((_, a) => [a.x, a.y]);
  const first = positions();
  expect(first.flat().every(Number.isFinite)).toBe(true);
  expect(positions()).toEqual(first);
});

test("filtre par état et montre le voisinage d’une compétence", async () => {
  render(<TreeView load={async () => demoTree()} Graph={() => <div />} />);
  const list = await screen.findByRole("region", { name: "Liste des compétences" });
  expect(screen.getByRole("status").textContent).toContain("démonstration");

  fireEvent.click(within(list).getByRole("button", { name: /Boucle d’agent/ }));
  const detail = screen.getByRole("region", { name: "Compétence choisie" });
  expect(within(detail).getByRole("button", { name: /Utilisation d’outils/ })).toBeTruthy();
  expect(within(detail).getByRole("button", { name: /Sous-agents/ })).toBeTruthy();
  expect(within(detail).getByRole("button", { name: /Pilotage d’ordinateur/ })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /Obsolète \(3\)/ }));
  expect(within(list).getAllByRole("button")).toHaveLength(3);
});

test("un graphe qui plante (pas de WebGL) laisse la liste utilisable", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<TreeView load={async () => demoTree()} Graph={() => {
    throw new Error("WebGL indisponible");
  }} />);
  expect((await screen.findByRole("alert")).textContent).toContain("ne peut pas s’afficher");
  expect(screen.getByRole("region", { name: "Liste des compétences" })).toBeTruthy();
  quiet.mockRestore();
});

test("« Ouvrir le cours » n'apparaît que pour une vraie compétence", async () => {
  const opened: string[] = [];
  const Graph = () => null;
  const skill = { ...demoTree().skills[0]!, id: "s1", title: "Ma compétence" };
  const { unmount } = render(<TreeView load={async () => ({ skills: [skill], edges: [], demo: false })} Graph={Graph} onOpenCourse={(id) => opened.push(id)} />);
  fireEvent.click(await screen.findByRole("button", { name: /Ma compétence/ }));
  fireEvent.click(screen.getByRole("button", { name: "Ouvrir le cours" }));
  expect(opened).toEqual(["s1"]);
  unmount();
  render(<TreeView load={async () => ({ ...demoTree(), skills: [skill] })} Graph={Graph} onOpenCourse={(id) => opened.push(id)} />);
  fireEvent.click(await screen.findByRole("button", { name: /Ma compétence/ }));
  expect(screen.queryByRole("button", { name: "Ouvrir le cours" })).toBeNull();
});
