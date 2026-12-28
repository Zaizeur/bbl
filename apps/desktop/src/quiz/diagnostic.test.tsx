import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { LessonView } from "../lesson/LessonView";
import { loadTree } from "../tree/tree-data";
import { assess, pickDiagnostic, UNKNOWN } from "./diagnostic";
import { DiagnosticPanel } from "./DiagnosticPanel";
import { choice, COURSE, draft, OK, order, setup } from "./quiz-fixtures";
import type { Answers, Question } from "./quiz";

afterEach(cleanup);

/** Huit choix sur la partie « Le préfixe » et une remise en ordre hors partie. */
const big = () => OK(draft({ choices: ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"].map((q) => choice(q)), orders: [order] }));
const ready = async () => {
  const s = setup([big()]);
  await s.quizzes.request("cache");
  await s.kick();
  return s;
};
const right = (questions: Question[]): Answers =>
  Object.fromEntries(questions.map((q) => [q.id, q.kind === "choice" ? q.options.findIndex((o) => o.correct) : [0, 1, 2]]));

test("diagnostic : 3 à 5 questions, et il en reste 5 pour le quiz noté", async () => {
  const { quizzes } = await ready();
  const all = (await quizzes.load("cache"))!.questions;
  expect(pickDiagnostic(all, COURSE)).toHaveLength(4);
  expect(pickDiagnostic(all.slice(0, 7), COURSE)).toHaveLength(0);
});

test("une partie n'est sue que si rien n'y est raté", async () => {
  const { quizzes } = await ready();
  const picked = (await quizzes.load("cache"))!.diagnostic;
  expect(assess(picked, COURSE, right(picked)).known).toEqual(["Le préfixe"]);
  expect(assess(picked, COURSE, { ...right(picked), [picked[0]!.id]: UNKNOWN }).known).toEqual([]);
});

test("tout juste : compétence bleue et non verte, quiz sans les questions posées, aucun appel de plus", async () => {
  const { db, quizzes, calls } = await ready();
  const before = (await quizzes.load("cache"))!;
  await quizzes.diagnose("cache", before.quizId!, right(before.diagnostic));
  const after = (await quizzes.load("cache"))!;
  expect(after.diagnosed).toEqual({ correct: 4, total: 4, known: ["Le préfixe"] });
  expect(after.diagnostic).toEqual([]);
  expect(after.canDiagnose).toBe(false);
  const asked = before.diagnostic.map((q) => q.id);
  expect(after.questions).toHaveLength(before.questions.length - asked.length);
  expect(after.questions.some((q) => asked.includes(q.id))).toBe(false);
  // Sans le point contesté, la diode dit l'apprentissage : commencée, pas acquise.
  await db.run("DELETE FROM skill_claim WHERE claim_id = 'c3'", []);
  expect((await loadTree(db)).skills.find((s) => s.id === "cache")!.diode).toBe("blue");
  expect(calls).toHaveLength(1);
  await expect(quizzes.diagnose("cache", before.quizId!, {})).rejects.toThrow("plus disponible");
});

test("rien à se situer sur un cours dont plus aucune source n'est sûre", async () => {
  const { db, quizzes } = setup([]);
  expect((await quizzes.load("cache"))!.canDiagnose).toBe(true);
  await db.run("UPDATE claim SET status = 'rejected'", []);
  expect((await quizzes.load("cache"))!.canDiagnose).toBe(false);
});

test("un quiz entamé ne propose plus de diagnostic", async () => {
  const { quizzes } = await ready();
  const s = (await quizzes.load("cache"))!;
  quizzes.draft(s.quizId!)[s.questions[0]!.id] = 0;
  expect((await quizzes.load("cache"))!.diagnostic).toEqual([]);
});

test("ouvrir le quiz retire le diagnostic : les deux ne montrent jamais les mêmes questions", async () => {
  const { quizzes } = await ready();
  await quizzes.start("cache");
  expect((await quizzes.load("cache"))!.diagnostic).toEqual([]);
});

test("à l'écran : se situer replie la partie déjà sue du cours", async () => {
  const { quizzes, lessons } = await ready();
  render(<LessonView lessons={lessons} skillId="cache" onSelect={() => {}} diagnostic={<DiagnosticPanel quizzes={quizzes} skillId="cache" />} />);
  fireEvent.click(await screen.findByRole("button", { name: "Me situer" }));
  for (const radio of screen.getAllByRole("radio", { name: "Bonne piste" })) fireEvent.click(radio);
  fireEvent.click(screen.getByRole("button", { name: "Valider mon diagnostic" }));
  expect(await screen.findByText(/d’après ton diagnostic/)).toBeTruthy();
  expect(screen.getByText(/au diagnostic\./)).toBeTruthy();
});
