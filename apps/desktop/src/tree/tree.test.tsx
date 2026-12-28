import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { DEMO_SKILLS, seedDemo } from "@bbl/demo";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { setLink } from "@bbl/import";
import { afterEach, expect, test, vi } from "vitest";
import type { Db } from "../queue/task-queue";
import { buildGraph } from "./layout";
import { mergeSkill, retireSkill } from "./skill-edit";
import { demoTree, loadTree } from "./tree-data";
import { TreeView } from "./TreeView";

afterEach(cleanup);

const migration = (name: string) => readFileSync(join(__dirname, "../../../../packages/contracts/migrations", name), "utf8");

function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration("001_init.sql"));
  sqlite.exec(migration("002_relevance_reason.sql"));
  sqlite.exec(migration("003_practice.sql"));
  sqlite.exec(migration("005_skill_link_refused.sql"));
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

test("une compétence acquise sans plus aucune source repasse « en cours », et redevient acquise avec une source", async () => {
  const { sqlite, db } = database();
  sqlite.exec(`INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','C');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('k','s','t','x','t');
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES ('c','k','c','c','fact','rejected');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('a','a','A','agents','beginner');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('a','c');
    INSERT INTO mastery (skill_id, started_at, quiz_passed_at, project_validated_at) VALUES ('a','x','x','x')`);
  expect((await loadTree(db)).skills).toMatchObject([{ diode: "blue", unsourced: true }]);
  render(<TreeView load={() => loadTree(db)} Graph={() => <div />} />);
  fireEvent.click((await screen.findAllByRole("button", { name: /A$/ })).at(-1)!);
  expect(screen.getByText(/Plus aucune source/)).toBeTruthy();
  sqlite.exec("UPDATE claim SET status = 'current'");
  expect((await loadTree(db)).skills).toMatchObject([{ diode: "green", unsourced: false }]);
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

function twoSkills() {
  const { sqlite, db } = database();
  sqlite.exec(`PRAGMA foreign_keys = ON;
    INSERT INTO source (id, kind, trust_level) VALUES ('s','manual','B');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('i','s','t','2026-12-01','x');
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('c1','i','a','a','fact'), ('c2','i','b','b','fact');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('a','a','A','t','beginner'), ('b','b','B','t','beginner'), ('z','z','Z','t','beginner');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('a','c1'), ('a','c2'), ('b','c2');
    INSERT INTO skill_edge VALUES ('a','b','neighbor'), ('z','a','prerequisite'), ('a','z','neighbor');
    INSERT INTO mastery (skill_id, started_at, quiz_passed_at, project_validated_at) VALUES ('a','2026-12-02','2026-12-03','2026-12-04');
    INSERT INTO review_card (id, skill_id, question, stability, difficulty, due_at) VALUES ('r','a','?',1,1,'2026-12-05');
    INSERT INTO lesson (id, skill_id, version, claim_ids, prompt_version, model) VALUES ('l','a',1,'[]','p','m');
    INSERT INTO quiz_attempt (id, lesson_id, answers, score, at) VALUES ('q','l','[]',1,'2026-12-05');`);
  const rows = (sql: string) => sqlite.prepare(sql).all().map((r) => Object.values(r).join(" "));
  return { db, rows };
}

test("fusionner garde toutes les affirmations et les liens, sans valider la compétence élargie", async () => {
  const { db, rows } = twoSkills();
  await mergeSkill(db, "a", "b");
  await expect(mergeSkill(db, "b", "a")).rejects.toThrow("introuvable");
  expect(rows("SELECT id FROM skill ORDER BY id")).toEqual(["b", "z"]);
  expect(rows("SELECT claim_id FROM skill_claim WHERE skill_id = 'b' ORDER BY claim_id")).toEqual(["c1", "c2"]);
  expect(rows("SELECT * FROM skill_edge ORDER BY from_id")).toEqual(["b z neighbor", "z b prerequisite"]);
  expect(rows("SELECT skill_id, started_at, quiz_passed_at FROM mastery")).toEqual(["b 2026-12-02 "]);
  expect(rows("SELECT skill_id, stale FROM lesson")).toEqual(["b 1"]);
  expect(rows("SELECT skill_id FROM review_card")).toEqual(["b"]);
  expect(rows("SELECT id FROM quiz_attempt")).toEqual(["q"]);
});

test("retirer efface la compétence, jamais les contenus ni les affirmations", async () => {
  const { db, rows } = twoSkills();
  await retireSkill(db, "a");
  expect(rows("SELECT id FROM skill ORDER BY id")).toEqual(["b", "z"]);
  expect(rows("SELECT id FROM claim ORDER BY id")).toEqual(["c1", "c2"]);
  expect(rows("SELECT id FROM knowledge_item")).toEqual(["i"]);
  expect(rows("SELECT * FROM skill_edge")).toEqual([]);
});

test("l’écran demande confirmation avant de fusionner", async () => {
  const merge = vi.fn(async () => {});
  const tree = { ...demoTree(), demo: false };
  const load = vi.fn(async () => tree);
  render(<TreeView load={load} Graph={() => <div />} edit={{ merge, retire: async () => {}, link: async () => {} }} />);
  const list = await screen.findByRole("region", { name: "Liste des compétences" });
  fireEvent.click(within(list).getByRole("button", { name: /Boucle d’agent/ }));
  const target = tree.skills.find((s) => s.title.startsWith("Sous-agents"))!;
  fireEvent.change(screen.getByLabelText("Fusionner dans"), { target: { value: target.id } });
  fireEvent.click(screen.getByRole("button", { name: "Fusionner" }));
  expect(merge).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmer" }));
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(merge).toHaveBeenCalledWith(expect.any(String), target.id);
});

test("les cours fusionnés gardent des versions distinctes", async () => {
  const { db, rows } = twoSkills();
  await db.run("INSERT INTO lesson (id, skill_id, version, claim_ids, prompt_version, model) VALUES ('m','b',1,'[]','p','m'), ('n','a',2,'[]','p','m')", []);
  await mergeSkill(db, "a", "b");
  expect(rows("SELECT id, version FROM lesson ORDER BY version")).toEqual(["m 1", "l 2", "n 3"]);
});

test("après une fusion, la destination montre son cours ; sans cours, elle montre celui qu'elle reçoit", async () => {
  const shown = async (setup: string) => {
    const { db, rows } = twoSkills();
    await db.run("UPDATE lesson SET course = '{}' WHERE id = 'l'", []);
    if (setup) await db.run(setup, []);
    await mergeSkill(db, "a", "b");
    return rows("SELECT id FROM lesson WHERE skill_id = 'b' AND course IS NOT NULL ORDER BY version DESC LIMIT 1");
  };
  expect(await shown("INSERT INTO lesson (id, skill_id, version, course, claim_ids, prompt_version, model) VALUES ('m','b',1,'{}','[]','p','m')")).toEqual(["m"]);
  expect(await shown("")).toEqual(["l"]);
  // Une leçon sans cours écrit ne masque pas le cours reçu.
  expect(await shown("INSERT INTO lesson (id, skill_id, version, claim_ids, prompt_version, model) VALUES ('m','b',1,'[]','p','m')")).toEqual(["l"]);
});

const task = (db: Db, id: string, skillId: string, status: string, kind = "lesson") =>
  db.run("INSERT INTO task_queue (id, kind, payload, priority, status, created_at) VALUES (?,?,?,1,?,'2026-12-24')",
    [id, kind, JSON.stringify({ skillId, lessonId: `cours-${id}` }), status]);

test.each(["lesson", "project"])("une tâche « %s » en attente suit la compétence fusionnée, sans payer deux fois", async (kind) => {
  const { db, rows } = twoSkills();
  await task(db, "t1", "a", "queued", kind);
  await task(db, "vieux", "a", "done", kind);
  await mergeSkill(db, "a", "b");
  expect(rows("SELECT json_extract(payload, '$.skillId'), json_extract(payload, '$.lessonId') FROM task_queue WHERE id = 't1'")).toEqual(["b cours-t1"]);

  const both = twoSkills();
  await task(both.db, "t1", "a", "queued", kind);
  await task(both.db, "t2", "b", "queued", kind);
  await mergeSkill(both.db, "a", "b");
  expect(both.rows("SELECT id, status FROM task_queue ORDER BY id")).toEqual(["t2 queued"]);
});

test.each(["lesson", "project", "review"])("une fusion attend la fin d'une tâche « %s » en cours", async (kind) => {
  const { db, rows } = twoSkills();
  await task(db, "t1", "a", "running", kind);
  await expect(mergeSkill(db, "a", "b")).rejects.toThrow("travaille encore");
  expect(rows("SELECT id FROM skill ORDER BY id")).toEqual(["a", "b", "z"]);
});

test("une fusion qui bouclerait les prérequis est refusée sans rien changer", async () => {
  const { db, rows } = twoSkills();
  await db.run("INSERT INTO skill_edge VALUES ('a','z','prerequisite'), ('z','b','prerequisite')", []);
  const before = rows("SELECT * FROM skill_claim ORDER BY skill_id, claim_id");
  await expect(mergeSkill(db, "a", "b")).rejects.toThrow("prérequis");
  await expect(mergeSkill(db, "b", "a")).rejects.toThrow("prérequis");
  expect(rows("SELECT * FROM skill_claim ORDER BY skill_id, claim_id")).toEqual(before);
});

test("les liens s'ajoutent, se corrigent et se retirent depuis la fiche", async () => {
  const { sqlite, db } = database();
  sqlite.exec("INSERT INTO skill (id, slug, title, typology, level) VALUES ('a','a','Alpha','t','beginner'), ('b','b','Beta','t','beginner')");
  const rows = () => sqlite.prepare("SELECT from_id || type || to_id AS e FROM skill_edge").all().map((r) => r.e);
  render(<TreeView load={() => loadTree(db)} Graph={() => null} edit={{
    retire: async () => {}, merge: async () => {}, link: (self, other, relation) => setLink(db, self, other, relation),
  }} />);
  const list = await screen.findByRole("region", { name: "Liste des compétences" });
  fireEvent.click(within(list).getByRole("button", { name: /Alpha/ }));
  const detail = screen.getByRole("region", { name: "Compétence choisie" });

  fireEvent.change(within(detail).getByLabelText("Relier à"), { target: { value: "b" } });
  fireEvent.click(within(detail).getByRole("button", { name: "Ajouter le lien" }));
  await within(detail).findByRole("button", { name: "Retirer le lien avec Beta" });
  expect(rows()).toEqual(["bprerequisitea"]);

  fireEvent.change(within(detail).getByLabelText("Relier à"), { target: { value: "b" } });
  fireEvent.change(within(detail).getByLabelText("Cette autre compétence est"), { target: { value: "neighbor" } });
  fireEvent.click(within(detail).getByRole("button", { name: "Corriger le lien" }));
  await within(detail).findByText("Voisines");
  expect(rows()).toEqual(["aneighborb"]);

  fireEvent.click(within(detail).getByRole("button", { name: "Retirer le lien avec Beta" }));
  await vi.waitFor(() => expect(within(detail).queryByText("Voisines")).toBeNull());
  expect(rows()).toEqual([]);
});
