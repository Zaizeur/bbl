import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { addReviewCard } from "../mastery/repo";
import type { Db } from "../queue/task-queue";
import type { Question } from "../quiz/quiz";
import { loadTree } from "../tree/tree-data";
import { createReviews, loadReview } from "./review";
import { ReviewPanel } from "./ReviewPanel";

afterEach(cleanup);

const LEARNED = new Date("2026-12-01T10:00:00Z");
const LATER = new Date("2027-06-01T10:00:00Z");

const base = (id: string, claimId: string) => ({
  id, level: "apply" as const, material: null, explanation: `Explication ${id}`, example: "Un exemple.",
  support: [{ text: "Passage.", claimIds: [claimId], quote: null }],
});
const choice = (id: string, claimId = "c1"): Question => ({
  ...base(id, claimId), kind: "choice", question: `Question ${id}`,
  options: ["juste", "faux un", "faux deux", "faux trois"].map((text, i) => ({ text, correct: i === 0, why: `Raison ${text}` })),
});
const order: Question = {
  ...base("o", "c1"), kind: "order", question: "Remets en ordre.",
  steps: ["écrire", "relire", "expirer"].map((text) => ({ text, why: "Place." })),
};

async function setup(questions: Question[]) {
  const sqlite = new DatabaseSync(":memory:");
  for (const m of ["001_init.sql", "002_relevance_reason.sql"]) sqlite.exec(readFileSync(join(__dirname, "../../../../packages/contracts/migrations", m), "utf8"));
  const db: Db = {
    all: async <T,>(sql: string, params: (string | number | null)[]) => sqlite.prepare(sql).all(...params) as T[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...params),
  };
  sqlite.exec(`
    INSERT INTO source (id, kind, domain, trust_level) VALUES ('s','manual','exemple.dev','C');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('cache','cache','Cache de prompt','models','beginner');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('k','s','Guide','2026-11-20T10:00:00Z','texte');
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES
      ('c1','k','Le cache réutilise un préfixe.','reuse a prefix','fact','current'),
      ('c2','k','Le cache dure une heure.','lasts one hour','fact','current');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache','c1'), ('cache','c2');
    INSERT INTO mastery (skill_id, quiz_passed_at, project_validated_at) VALUES ('cache','2026-12-01T10:00:00Z','2026-12-01T10:00:00Z');`);
  for (const q of questions) await addReviewCard(db, { skillId: "cache", question: JSON.stringify(q), grade: "good" }, LEARNED);
  return { sqlite, db };
}

const cards = (sqlite: DatabaseSync) =>
  sqlite.prepare("SELECT due_at AS dueAt, lapses FROM review_card ORDER BY rowid").all() as { dueAt: string; lapses: number }[];

test("ne propose que les cartes échues dont la preuve est encore sûre", async () => {
  const { sqlite, db } = await setup([choice("a"), choice("b", "c2")]);
  expect(await loadReview(db, LEARNED)).toEqual({ due: [], skipped: 0 });
  sqlite.exec("UPDATE claim SET status = 'obsolete' WHERE id = 'c2'");
  const review = await loadReview(db, LATER);
  expect(review.due.map((d) => d.question.question)).toEqual(["Question a"]);
  expect(review.skipped).toBe(1);
});

test("une question écartée ne rend pas la compétence « à réviser »", async () => {
  const { sqlite, db } = await setup([choice("b", "c2")]);
  expect((await loadTree(db, LATER)).skills[0]!.diode).toBe("yellow");
  sqlite.exec("UPDATE claim SET status = 'rejected' WHERE id = 'c2'");
  expect((await loadTree(db, LATER)).skills[0]!.diode).toBe("green");
});

test("une réponse replanifie la carte une seule fois ; une erreur la fait revenir plus tôt", async () => {
  const { sqlite, db } = await setup([choice("a"), choice("b")]);
  const reviews = createReviews(async () => db, () => LATER);
  const [first, second] = (await reviews.load()).due;
  await Promise.all([reviews.answer(first!.cardId, first!.question, 0), reviews.answer(first!.cardId, first!.question, 0)]);
  await reviews.answer(second!.cardId, second!.question, 1);
  const [ok, ko] = cards(sqlite);
  expect(ok!.lapses).toBe(0);
  expect(ko!.lapses).toBe(1);
  expect(Date.parse(ko!.dueAt)).toBeLessThan(Date.parse(ok!.dueAt));
  // Carte déjà replanifiée : une réponse tardive ne compte pas.
  await reviews.answer(first!.cardId, first!.question, 1);
  expect(cards(sqlite)[0]).toEqual(ok);
  expect((await reviews.load()).due).toEqual([]);
});

test("l'écran pose les questions une par une, les corrige et fait le bilan", async () => {
  const { sqlite, db } = await setup([choice("a"), order]);
  render(<ReviewPanel reviews={createReviews(async () => db, () => LATER)} />);
  fireEvent.click(await screen.findByRole("button", { name: "Réviser (2)" }));
  const validate = () => screen.getByRole("button", { name: "Valider" }) as HTMLButtonElement;
  expect(validate().disabled).toBe(true);
  expect(screen.queryByText("Explication a")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "faux un" }));
  fireEvent.click(validate());
  expect(await screen.findByText("✗ Faux")).toBeTruthy();
  expect(screen.getByText("Explication a")).toBeTruthy();
  expect(cards(sqlite)[0]!.lapses).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Question suivante" }));
  // Une remise en ordre affichée a déjà une réponse, jamais la bonne.
  fireEvent.click(validate());
  fireEvent.click(await screen.findByRole("button", { name: "Voir le bilan" }));
  expect(screen.getByRole("status").textContent).toContain("0 sur 2");
  fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
  expect(await screen.findByText("Rien à réviser pour l’instant.")).toBeTruthy();
});

test("pendant l'enregistrement, la réponse est figée, même après avoir relancé la révision", async () => {
  const { db } = await setup([choice("a")]);
  const real = createReviews(async () => db, () => LATER);
  let release = () => {};
  const slow = new Promise<undefined>((done) => (release = () => done(undefined)));
  render(<ReviewPanel reviews={{ load: real.load, answer: () => slow }} />);
  fireEvent.click(await screen.findByRole("button", { name: "Réviser (1)" }));
  fireEvent.click(screen.getByRole("radio", { name: "faux un" }));
  fireEvent.click(screen.getByRole("button", { name: "Valider" }));
  expect((screen.getByRole("button", { name: "Valider" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("radio", { name: "juste" }).closest("fieldset:disabled")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Arrêter" }));
  fireEvent.click(screen.getByRole("button", { name: "Réviser (1)" }));
  await act(async () => release());
  // L'ancienne réponse ne corrige pas la nouvelle révision.
  expect(screen.queryByText("✗ Faux")).toBeNull();
});

const short: Question = {
  ...base("s", "c1"), kind: "short", question: "Pourquoi ?", expected: "Parce que le début est relu.", criteria: ["Le début est relu"],
};

test("réponse écrite en révision : sans appel, la personne voit la réponse attendue et se note", async () => {
  const { sqlite, db } = await setup([short]);
  const reviews = createReviews(async () => db, () => LATER);
  await expect(reviews.answer((await reviews.load()).due[0]!.cardId, short, "x")).rejects.toThrow("non notée");
  render(<ReviewPanel reviews={reviews} />);
  fireEvent.click(await screen.findByRole("button", { name: "Réviser (1)" }));
  const reveal = screen.getByRole("button", { name: "Voir la réponse attendue" }) as HTMLButtonElement;
  expect(reveal.disabled).toBe(true);
  expect(screen.queryByText("Parce que le début est relu.")).toBeNull();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Le début repasse." } });
  fireEvent.click(reveal);
  expect(screen.getByText("Parce que le début est relu.")).toBeTruthy();
  expect(screen.queryByText("✗ Faux")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "J’avais faux" }));
  expect(await screen.findByText(/0 sur 1 juste/)).toBeTruthy();
  expect(cards(sqlite)[0]).toMatchObject({ lapses: 1 });
});

test("difficile ou facile : la même révision est replanifiée plus tôt ou plus tard, comptée une fois", async () => {
  const { sqlite, db } = await setup([choice("a"), choice("b"), choice("c")]);
  const reviews = createReviews(async () => db, () => LATER);
  const due = (await reviews.load()).due;
  const regrade = await Promise.all(due.map((d) => reviews.answer(d.cardId, d.question, 0)));
  await regrade[0]!("hard");
  await regrade[2]!("easy");
  const [hard, good, easy] = cards(sqlite).map((c) => Date.parse(c.dueAt));
  expect(hard).toBeLessThan(good!);
  expect(good).toBeLessThan(easy!);
  expect(cards(sqlite).map((c) => c.lapses)).toEqual([0, 0, 0]);
});

test("à l'écran, une bonne réponse peut être dite facile ; une fausse non", async () => {
  const { sqlite, db } = await setup([choice("a"), choice("b")]);
  render(<ReviewPanel reviews={createReviews(async () => db, () => LATER)} />);
  fireEvent.click(await screen.findByRole("button", { name: "Réviser (2)" }));
  fireEvent.click(screen.getByRole("radio", { name: "juste" }));
  fireEvent.click(screen.getByRole("button", { name: "Valider" }));
  const before = await screen.findByRole("button", { name: "C’était facile" }).then((b) => [b, cards(sqlite)[0]!.dueAt] as const);
  await act(async () => fireEvent.click(before[0]));
  expect(Date.parse(cards(sqlite)[0]!.dueAt)).toBeGreaterThan(Date.parse(before[1]));
  fireEvent.click(screen.getByRole("radio", { name: "faux un" }));
  fireEvent.click(screen.getByRole("button", { name: "Valider" }));
  expect(await screen.findByText("✗ Faux")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "C’était facile" })).toBeNull();
});
