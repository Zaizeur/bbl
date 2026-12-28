import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { loadHome } from "../home/HomeView";
import { addReviewCard } from "../mastery/repo";
import { createLessons } from "./lessons";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import { COURSE, database, passage } from "../quiz/quiz-fixtures";
import { updatedSince } from "../quiz/quiz";
import { loadReview } from "../review/review";
import type { Course } from "./course";
import { loadDossier } from "./dossier";
import { LessonView } from "./LessonView";

afterEach(cleanup);

const LONG: Course = {
  ...COURSE,
  concept: [
    COURSE.concept[0]!,
    { heading: "La durée", analogy: null, figure: null, passages: [
      { ...passage("Il expire après cinq minutes et relit un préfixe.", ["c2", "c1"]), example: "sleep 300" }, passage("Au bout de cinq minutes, rien ne reste.", ["c2"]),
    ] },
  ],
  beforeAfter: [{ ...passage("Relance avant cinq minutes.", ["c2"]), before: "Laisser passer du temps." }],
  essentials: [passage("Cinq minutes, pas plus.", ["c2"])],
};
const support = [{ text: "Après cinq minutes, le cache est vide.", claimIds: ["c2"], quote: null }];
const question = { id: "q2", kind: "short", level: "recall", question: "Combien de temps ?", material: null, expected: "Cinq minutes.", criteria: ["cinq"], explanation: "Voilà.", example: "Un four.", support };

function setup(course: Course = LONG) {
  const { sqlite, db } = database();
  sqlite.exec("DELETE FROM skill_claim WHERE claim_id = 'c3'; UPDATE claim SET status = 'rejected' WHERE id = 'c3'");
  sqlite.prepare("UPDATE lesson SET course = ?").run(JSON.stringify(course));
  sqlite.exec(`INSERT INTO source (id, kind, domain, trust_level) VALUES ('off','manual','docs.dev','A');
    INSERT INTO knowledge_item (id, source_id, title, published_at, imported_at, text, status) VALUES ('n','off','Doc officielle','2026-12-27T10:00:00Z','2026-12-28T10:00:00Z','texte','classified')`);
  const claim = (id: string, text: string, linked = true) => {
    sqlite.prepare("INSERT INTO claim (id, item_id, text, quote, sort) VALUES (?,'n',?,'an exact quote','fact')").run(id, text);
    if (linked) sqlite.prepare("INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache', ?)").run(id);
  };
  const replace = (old: string, by: string, status = "obsolete") => sqlite.prepare("UPDATE claim SET status = ?, superseded_by = ? WHERE id = ?").run(status, by, old);
  let n = 0;
  const lessons = createLessons({
    db, queue: { on: () => {}, enqueue: async () => "" } as never, provider: { call: async () => { throw new Error("aucun appel attendu"); } } as never,
    settings: () => DEFAULT_SETTINGS, newId: () => `id${++n}`, kick: async () => {}, paused: () => null, subscribe: () => () => {}, changed: () => {},
  });
  return { sqlite, db, lessons, claim, replace, course: async () => (await lessons.load("cache"))!.course! };
}

test("montre pour chaque passage dépassé la raison, la source et ce qu'il deviendra", async () => {
  const { lessons, claim, replace } = setup();
  expect((await lessons.load("cache"))!.changes).toBeNull();
  claim("c9", "Le cache dure une heure", false);
  replace("c2", "c9");
  const { touched, fresh } = (await lessons.load("cache"))!.changes!;
  expect(fresh).toEqual([]);
  expect(touched.map((t) => [t.where, t.fate, t.next])).toEqual([
    ["La durée", "replaced", "Le cache dure une heure. Le cache réutilise un préfixe."],
    ["La durée", "replaced", "Le cache dure une heure."],
    ["Avant / après", "replaced", "Le cache dure une heure."],
    ["Pièges", "merged", null],
    ["L’essentiel", "replaced", "Le cache dure une heure."],
  ]);
  expect(touched[0]!.causes).toEqual([{ kind: "obsolete", claim: "Le cache dure cinq minutes.",
    by: { id: "c9", text: "Le cache dure une heure", quote: "an exact quote", source: "Doc officielle · docs.dev · 27/12/2026" } }]);
});

test("remplace dans le cours en place : même leçon, quiz, progression et le reste intacts", async () => {
  const { sqlite, db, lessons, claim, replace, course } = setup();
  sqlite.exec(`UPDATE lesson SET quiz = '{"id":"z","promptVersion":"p","model":"m","questions":[]}';
    INSERT INTO mastery (skill_id, quiz_passed_at) VALUES ('cache','2026-12-21T00:00:00Z')`);
  claim("c9", "Le cache dure une heure", false);
  replace("c2", "c9");
  await Promise.all([lessons.update("cache"), lessons.update("cache")]);
  const next = await course();
  expect(next.concept[0]).toEqual({ ...COURSE.concept[0] });
  expect(next.concept[1]!.passages[0]).toMatchObject({ claimIds: ["c9", "c1"], example: null, was: { text: "Il expire après cinq minutes et relit un préfixe." } });
  expect(next.beforeAfter[0]).toMatchObject({ before: "Le cache dure cinq minutes.", text: "Le cache dure une heure." });
  expect(next.pitfalls).toMatchObject([{ merged: true, text: "Après cinq minutes, le cache est vide." }]);
  expect((await lessons.load("cache"))!.changes).toBeNull();
  expect(sqlite.prepare("SELECT id, version, json_extract(quiz, '$.id') AS quiz FROM lesson").all()).toEqual([{ id: "l", version: 1, quiz: "z" }]);
  expect(sqlite.prepare("SELECT quiz_passed_at AS at FROM mastery").all()).toEqual([{ at: "2026-12-21T00:00:00Z" }]);
  // Le quiz et la vidéo savent ce qu'ils n'ont pas vu.
  const d = (await loadDossier(db, "cache"))!;
  expect([updatedSince(next, d, undefined), updatedSince(next, d, "2999")]).toEqual([4, 0]);
});

test("suit une chaîne de remplacements, et attend tant que le dernier est contesté", async () => {
  const { sqlite, lessons, claim, replace, course } = setup(COURSE);
  claim("c8", "Le cache dure dix minutes.");
  claim("c9", "Le cache dure une heure.");
  replace("c2", "c8");
  replace("c8", "c9", "rejected");
  expect((await lessons.load("cache"))!.changes!.touched).toMatchObject([{ next: "Le cache dure une heure." }]);
  sqlite.exec("UPDATE claim SET status = 'contested' WHERE id = 'c9'");
  expect((await lessons.load("cache"))!.changes!.touched).toMatchObject([{ fate: "wait" }]);
  await lessons.update("cache");
  expect((await course()).pitfalls[0]!.text).toBe("Après cinq minutes, le cache est vide.");
});

test("un remplacement annulé rend le texte d'origine", async () => {
  const { sqlite, lessons, claim, replace, course } = setup();
  claim("c9", "Le cache dure une heure.");
  replace("c2", "c9");
  await lessons.update("cache");
  sqlite.exec("UPDATE claim SET status = 'to_test', superseded_by = NULL WHERE id = 'c2'; UPDATE claim SET status = 'rejected' WHERE id = 'c9'");
  await lessons.update("cache");
  const back = await course();
  expect(back.concept[1]!.passages[0]).toMatchObject({ text: "Il expire après cinq minutes et relit un préfixe.", example: "sleep 300", was: null });
  expect(back.beforeAfter[0]).toMatchObject({ before: "Laisser passer du temps.", text: "Relance avant cinq minutes." });
  render(<LessonView lessons={lessons} skillId="cache" onSelect={() => {}} />);
  // Un passage fondu dans un autre réapparaît lui aussi.
  expect(await screen.findByText(/Après cinq minutes, le cache est vide/)).toBeTruthy();
});

test("une source contestée ou supprimée masque le passage sans l'effacer", async () => {
  const { sqlite, lessons, claim, course } = setup(COURSE);
  claim("c9", "Le cache dure une heure.");
  sqlite.exec("UPDATE claim SET status = 'contested' WHERE id = 'c2'; INSERT INTO claim_relation VALUES ('c9','c2','contradicts',NULL); DELETE FROM skill_claim WHERE claim_id = 'c1'");
  const { touched } = (await lessons.load("cache"))!.changes!;
  expect(touched.map((t) => [t.fate, t.causes[0]!.kind, t.causes[0]!.by?.id])).toEqual([["wait", "removed", undefined], ["wait", "contested", "c9"]]);
  await lessons.update("cache");
  expect((await course()).pitfalls).toHaveLength(1);
});

test("annonce les nouveautés, pas ce qui redit un point connu, et cesse à la demande", async () => {
  const { sqlite, lessons, claim } = setup(COURSE);
  claim("n1", "Le cache accepte les images.");
  claim("n2", "Le préfixe est réutilisé.");
  sqlite.exec("INSERT INTO claim_relation VALUES ('n2','c1','refines','[même] idem')");
  expect((await lessons.load("cache"))!.changes!.fresh.map((f) => f.id)).toEqual(["n1"]);
  await lessons.dismiss("cache");
  expect((await lessons.load("cache"))!.changes).toBeNull();
});

test("les révisions suivent : une carte sur la nouvelle version, due tout de suite, une seule fois", async () => {
  const { sqlite, db, lessons, claim, replace } = setup();
  const long = new Date("2026-12-01T00:00:00Z");
  await addReviewCard(db, { skillId: "cache", question: JSON.stringify(question), grade: "good" }, long);
  claim("c9", "Le cache dure une heure.");
  replace("c2", "c9");
  expect((await lessons.load("cache"))!.changes!).toMatchObject({ cards: 1, impact: { questions: 0, scenes: 0, steps: 0 } });
  expect(await loadReview(db)).toMatchObject({ due: [], skipped: 1 });
  await lessons.update("cache");
  sqlite.exec("UPDATE lesson SET course = '" + JSON.stringify(COURSE).replace(/'/g, "''") + "'");
  await lessons.update("cache");
  const { due } = await loadReview(db);
  expect(due).toHaveLength(1);
  // Remplacé une deuxième fois : une seule carte, sur la dernière version.
  claim("c10", "Le cache dure deux heures.");
  replace("c9", "c10");
  await lessons.update("cache");
  expect((await loadReview(db)).due.map((x) => x.question.kind === "short" && x.question.expected)).toEqual(["Le cache dure deux heures."]);
  expect(due[0]!.question).toMatchObject({ kind: "short", expected: "Le cache dure une heure.", support: [{ claimIds: ["c9"] }] });
});

test("l'accueil conseille d'abord le cours dépassé, puis l'écran le met à jour", async () => {
  const { db, lessons, claim, replace } = setup();
  claim("c9", "Le cache dure une heure.");
  replace("c2", "c9");
  expect((await loadHome(db)).steps[0]).toMatchObject({ kind: "update", skill: { id: "cache" }, reason: "5 passages de son cours sont dépassés : le remplacement est prêt." });
  render(<LessonView lessons={lessons} skillId="cache" onSelect={() => {}} />);
  expect(await screen.findByText("5 passages touchés, dont 5 à remplacer")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Mettre à jour ces passages" }));
  expect((await screen.findAllByText(/Mis à jour le/)).length).toBe(4);
  expect(screen.queryByRole("heading", { name: "Ce qui a changé depuis ce cours" })).toBeNull();
  expect((await loadHome(db)).steps.some((s) => s.kind === "update")).toBe(false);
});

test("un cours réécrit sans le point remplacé laisse quand même suivre les révisions", async () => {
  const { sqlite, db, lessons, claim, replace } = setup({ ...COURSE, pitfalls: [] });
  await addReviewCard(db, { skillId: "cache", question: JSON.stringify(question), grade: "good" });
  claim("c9", "Le cache dure une heure.", false);
  replace("c2", "c9");
  expect((await lessons.load("cache"))!.changes).toMatchObject({ touched: [], cards: 1 });
  await lessons.update("cache");
  expect((await loadReview(db)).due).toHaveLength(1);
  // La source du remplaçant garde son propre classement.
  expect(sqlite.prepare("SELECT 1 FROM skill_claim WHERE claim_id = 'c9'").all()).toEqual([]);
});

test("cours d'avant, plafonné à 60 affirmations : le reste de ses sources n'est jamais annoncé comme nouveau", async () => {
  const { sqlite, lessons, claim } = setup(COURSE);
  for (let i = 0; i < 70; i++) claim(`x${i}`, `Fait ${i}.`);
  sqlite.prepare("UPDATE lesson SET claim_ids = ?").run(JSON.stringify(["c1", "c2", ...Array.from({ length: 58 }, (_, i) => `x${i}`)]));
  sqlite.exec(`INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('k2','s','Autre','2026-12-28T10:00:00Z','t','classified');
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('y','k2','Du neuf.','q','fact'); INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache','y')`);
  expect((await lessons.load("cache"))!.changes!.fresh.map((f) => f.id)).toEqual(["y"]);
  await lessons.dismiss("cache");
  expect((await lessons.load("cache"))!.changes).toBeNull();
});
