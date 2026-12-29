import type { LlmRequest, LlmResult } from "@bbl/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { createClasser } from "../classer/runtime";
import { COURSE, database } from "../quiz/quiz-fixtures";
import { DEFAULT_SETTINGS, type AgentSettings } from "../settings/agent-settings";
import type { Course, CourseDraft } from "./course";
import { isCopied, loadDossier } from "./dossier";
import { narrowDossier } from "./extend";
import { LessonView } from "./LessonView";

afterEach(cleanup);

const p = (text: string, refs = ["A1"]) => ({ text, refs, quote: null });
const node = (label: string) => ({ icon: "book" as const, label, detail: null, everyday: null, group: null });
const figure = { kind: "steps" as const, title: "Une image en cache", nodes: [node("Envoi"), node("Relecture")], caption: "Elle est relue.", refs: ["A1"], quote: null };
const added: CourseDraft = {
  objectives: ["Mettre une image en cache", "Choisir"], why: [p("Tu envoies des images.")],
  concept: [{ heading: "Le préfixe", passages: [{ ...p("Une image se met en cache."), example: null }], analogy: { text: "Un album.", limit: "Il vieillit." }, figure }],
  beforeAfter: [], pitfalls: [p("Changer l’image vide le cache.")], essentials: [p("Les images aussi."), p("Encore."), p("Et encore.")],
};
const OK = (value: unknown): LlmResult<never> => ({ ok: true, value: value as never, attempts: 1,
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, durationMs: 1, model: "m" } });

const LONG = "x".repeat(3000);
function setup(course: Course = COURSE, answers = [OK(added)], settings: AgentSettings = DEFAULT_SETTINGS) {
  const { sqlite, db } = database();
  sqlite.prepare("UPDATE lesson SET course = ?, quiz = ?").run(JSON.stringify(course), '{"id":"z","promptVersion":"p","model":"m","questions":[]}');
  sqlite.prepare("INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('n','s','Notes','2026-12-28T10:00:00Z',?,'classified')")
    .run(`DEBUT ${LONG} Images can be cached too. ${LONG} FIN`);
  sqlite.exec(`INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('n1','n','Le cache accepte les images.','Images can be cached too.','fact');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache','n1')`);
  const calls: LlmRequest<unknown>[] = [];
  const { api, kick } = createClasser({
    db, settings: () => settings, workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
    provider: { id: "fake", status: async () => ({ ready: true, detail: "" }), call: async (req) => {
      calls.push(req as LlmRequest<unknown>);
      return req.agent === "pedagogy_verifier" ? OK({ findings: [] }) : answers[Math.min(calls.length, answers.length) - 1]!;
    } },
    fetch: async () => { throw new Error("hors ligne"); }, parseHtml: () => document,
  });
  return { sqlite, db, calls, kick, lessons: api.lessons };
}

test("le dossier réduit ne garde que les points à ajouter, le voisinage de leur citation et les points interdits", async () => {
  const d = narrowDossier((await loadDossier(setup().db, "cache"))!, ["n1"]);
  expect(d.claims.map((c) => c.id)).toEqual(["n1", "c3"]);
  expect(d.items.map((i) => i.id)).toEqual(["n"]);
  expect(d.items[0]!.text).toContain("Images can be cached too.");
  expect(d.items[0]!.text.length).toBeLessThan(700);
});

test("le voisinage garde les retours à la ligne et l'indentation du code, sans ligne coupée", async () => {
  const { sqlite, db } = setup();
  const code = `def envoyer(image):\n    if image:\n        return cache(image)`;
  // La longue ligne d'avant et d'après est coupée à 300 caractères ; les lignes de code restent entières.
  sqlite.prepare("UPDATE knowledge_item SET text = ? WHERE id = 'n'").run(`${LONG}\n\n${code}\n\nImages   can be\ncached too.\n${code}\n${LONG}`);
  const d = narrowDossier((await loadDossier(db, "cache"))!, ["n1"]);
  const text = d.items[0]!.text;
  expect(text).toContain(`${code}\n\nImages   can be\ncached too.\n${code}\n`);
  expect(text.length).toBeLessThan(1000);
  expect(isCopied(code, d)).toBe(true);
  // Deux voisinages disjoints qui complètent la même ligne ne la répètent pas.
  const shared = "b".repeat(150);
  sqlite.prepare("UPDATE knowledge_item SET text = ? WHERE id = 'n'").run(`Images can be cached too. ${"a".repeat(249)}\n${shared}\n${"c".repeat(249)} Le cache expire vite.`);
  sqlite.exec(`INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('n2','n','Il expire.','Le cache expire vite.','fact');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache','n2')`);
  const both = narrowDossier((await loadDossier(db, "cache"))!, ["n1", "n2"]).items[0]!.text;
  expect(both.split(shared)).toHaveLength(2);
});

test("ajoute une partie au cours en place, une seule fois, sans toucher au reste ni au quiz", async () => {
  const { sqlite, lessons, calls, kick } = setup();
  await Promise.all([lessons.extend("cache"), lessons.extend("cache")]);
  await kick();
  expect(calls.map((c) => c.promptVersion)).toEqual(["author_course@3", "verify_course@1"]);
  // Un ajout, pas un second cours : le format n'accepte qu'une partie pour un point.
  expect(calls[0]!.schema.safeParse(added).success).toBe(true);
  expect(calls[0]!.schema.safeParse({ ...added, concept: [added.concept[0], added.concept[0]] }).success).toBe(false);
  const { course, changes, pending } = (await lessons.load("cache"))!;
  expect([pending, changes]).toEqual([false, null]);
  expect(course!.concept[0]).toEqual(COURSE.concept[0]);
  expect(course!.concept[1]).toMatchObject({ heading: "Le préfixe (2)", at: expect.any(String), figure: { title: "Une image en cache" }, passages: [{ claimIds: ["n1"], at: expect.any(String) }] });
  expect([course!.objectives, course!.why]).toEqual([COURSE.objectives, COURSE.why]);
  expect([course!.pitfalls.length, course!.essentials.length]).toEqual([2, 1]);
  expect(sqlite.prepare("SELECT id, json_extract(quiz, '$.id') AS quiz FROM lesson").all()).toEqual([{ id: "l", quiz: "z" }]);
  // Rejouée après une coupure : rien à payer.
  sqlite.exec("UPDATE task_queue SET status = 'queued'");
  await kick();
  expect(calls).toHaveLength(2);
});

test("un cours réécrit pendant l'attente n'est ni complété ni payé deux fois", async () => {
  const { sqlite, lessons, calls, kick } = setup();
  sqlite.exec("UPDATE task_queue SET status = 'done'");
  calls.push = (...c) => {
    sqlite.exec("INSERT INTO lesson (id, skill_id, version, course, claim_ids, prompt_version, model) SELECT 'neuf', skill_id, 2, course, '[\"c1\",\"c2\",\"n1\"]', 'p', 'm' FROM lesson WHERE id = 'l'");
    return Array.prototype.push.apply(calls, c);
  };
  await lessons.extend("cache");
  await kick();
  expect(calls).toHaveLength(1);
  expect((await lessons.load("cache"))!.course!.concept).toHaveLength(1);
});

test("coupée juste après l'enregistrement, sans Vérificateur : la partie n'est pas ajoutée deux fois", async () => {
  const { sqlite, lessons, kick, calls } = setup(COURSE, undefined, { preset: "balanced", overrides: { pedagogy_verifier: { enabled: false } } });
  await lessons.extend("cache");
  // La tâche garde son brouillon, comme si l'app s'était fermée avant de l'effacer.
  sqlite.exec("CREATE TRIGGER coupe BEFORE UPDATE ON task_queue WHEN OLD.payload LIKE '%\"draft\"%' AND NEW.payload NOT LIKE '%\"draft\"%' BEGIN SELECT RAISE(IGNORE); END");
  await kick();
  sqlite.exec("UPDATE task_queue SET status = 'queued'");
  await kick();
  expect(calls).toHaveLength(1);
  expect((await lessons.load("cache"))!.course!.concept).toHaveLength(2);
});

test("refus de l'Auteur : le cours reste, la raison s'affiche, les points restent signalés", async () => {
  const { lessons, kick } = setup(COURSE, [OK({ ...added, concept: [{ ...added.concept[0]!, passages: [{ ...p("Faux.", ["A9"]), example: null }] }] })]);
  await lessons.extend("cache");
  await kick();
  const state = (await lessons.load("cache"))!;
  expect(state.course).toEqual(COURSE);
  expect(state.notice).toContain("Cours refusé");
  expect(state.changes!.fresh).toHaveLength(1);
});

test("un schéma dépassé se redessine dans la partie ajoutée, puis n'est plus signalé", async () => {
  const { refs: _, ...shape } = figure;
  const old = { ...shape, title: "Ancien schéma", claimIds: ["c1"], quote: null };
  const { sqlite, lessons, kick } = setup({ ...COURSE, concept: [{ ...COURSE.concept[0]!, figure: old }] });
  await lessons.dismiss("cache");
  sqlite.exec("UPDATE claim SET status = 'obsolete', superseded_by = 'n1' WHERE id = 'c1'");
  render(<LessonView lessons={lessons} skillId="cache" onSelect={() => {}} />);
  expect(await screen.findByText("Schéma : Ancien schéma")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Mettre à jour ces passages" }));
  fireEvent.click(await screen.findByRole("button", { name: "Redessiner ce qui est dépassé" }));
  await screen.findByText(/Ajouté le/);
  await kick();
  expect((await lessons.load("cache"))!.changes).toBeNull();
  expect(screen.queryByRole("figure", { name: "Ancien schéma" })).toBeNull();
  expect(screen.getByRole("figure", { name: "Une image en cache" })).toBeTruthy();
});
