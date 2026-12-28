import type { LlmResult } from "@bbl/contracts";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { loadDossier } from "../lesson/dossier";
import { dueCards, markProjectValidated } from "../mastery/repo";
import { mergeSkill } from "../tree/skill-edit";
import { buildQuizInput, checkQuiz, displayOrder, echoesExcluded, isCorrect, Question, type QuizDraft } from "./quiz";
import { choice, COURSE, database, draft, OK, option, passage, setup, type Choice } from "./quiz-fixtures";
import { QuizPanel } from "./QuizPanel";

afterEach(cleanup);

let n = 0;
const id = () => `q${++n}`;
const check = async (d: QuizDraft) => checkQuiz(d, COURSE, (await loadDossier(database().db, "cache"))!, id);

test("l'entrée numérote les passages prouvés et liste les points interdits et les questions passées", async () => {
  const input = buildQuizInput(COURSE, (await loadDossier(database().db, "cache"))!, [
    { question: "Déjà vue ?", material: null, correct: false },
    { question: "Trouve le problème.", material: "Tour 1 : low\nTour 2 : high", correct: false },
  ]);
  expect(input).toContain("P1 Le début du prompt est réutilisé.\n   Citation : « reuse a prefix »");
  expect(input).toContain("P2 [à tester] Après cinq minutes");
  expect(input).not.toContain("transition");
  expect(input).toContain("## Points interdits\n- Le cache dure une heure.");
  expect(input).toContain("- (ratée) Déjà vue ?\n- (ratée) Trouve le problème. Texte à examiner : « Tour 1 : low Tour 2 : high »");
});

test.each<[string, Partial<Choice>]>([
  ["aucun passage du cours", { refs: ["P9"] }],
  ["pas exactement une bonne réponse", { options: [option("a", true), option("b", true), option("c"), option("d")] }],
  ["deux réponses identiques", { options: [option("a", true), option("b"), option("B"), option("d")] }],
  ["bonne réponse trahie par sa longueur", { options: [option("une réponse très longue et très précise", true), option("b"), option("c"), option("d")] }],
  ["chiffre absent des preuves", { explanation: "Le cache coûte 10 % du prix." }],
  ["point interdit", { question: "Combien de temps dure le cache ?", options: [option("Une heure", true), option("Un jour"), option("Un mois"), option("Un an")] }],
  ["point interdit", { question: "Combien de temps dure le cache ?", options: [option("Cinq minutes", true), option("Une heure"), option("Un mois"), option("Un an")] }],
])("retire une question : %s", async (reason, over) => {
  const { questions, rejected, refusal } = await check(draft({ choices: [...draft().choices, choice("Douteuse", over)] }));
  expect(rejected.map((r) => r.reason)).toEqual([reason]);
  expect(questions).toHaveLength(5);
  expect(refusal).toBeNull();
});

test("garde une question juste sur un sujet débattu, et un chiffre donné par l'énoncé", async () => {
  const d = (await loadDossier(database().db, "cache"))!;
  expect(echoesExcluded("Combien de temps dure le cache ? Cinq minutes", d)).toBe(false);
  const r = await check(draft({ choices: [...draft().choices, choice("Tu fais 12 appels.", { explanation: "Les 12 appels partagent le début." })] }));
  expect(r.rejected).toEqual([]);
});

test("un chiffre de la partie « avant » du passage cité est une preuve", async () => {
  const course = { ...COURSE, beforeAfter: [{ ...passage("Le début reste fixe.", ["c1"]), before: "Tu renvoies 40 pages." }] };
  const d = (await loadDossier(database().db, "cache"))!;
  const r = checkQuiz(draft({ choices: [...draft().choices, choice("Q5", { refs: ["P2"], explanation: "Les 40 pages sont relues." })] }), course, d, id);
  expect(r.rejected).toEqual([]);
  expect(r.questions[4]!.support[0]!.text).toContain("40 pages");
});

test("refuse un quiz trop court ou trop souvent faux", async () => {
  expect((await check(draft({ orders: [] }))).refusal).toContain("seulement 4 questions");
  const bad = ["a", "b", "c"].map((q) => choice(q, { refs: [] }));
  expect((await check(draft({ choices: [...draft().choices, ...bad] }))).refusal).toContain("3 questions sur 8");
});

test("mélange les réponses de façon stable, jamais dans le bon ordre", async () => {
  const [q] = (await check(draft())).questions.filter((x) => x.kind === "order");
  const first = new Set<number>();
  for (let i = 0; i < 60; i++) {
    const o = displayOrder({ ...q!, id: `x${i}` });
    expect([...o].sort()).toEqual([0, 1, 2]);
    expect(isCorrect(q!, o)).toBe(false);
    first.add(o[0]!);
  }
  expect(first.size).toBe(3);
  expect(displayOrder(q!)).toEqual(displayOrder(q!));
  expect(isCorrect(q!, [0, 1, 2])).toBe(true);
});

const right = (q: Question) => (q.kind === "choice" ? 0 : [0, 1, 2]);

test("quiz réussi : tentative, cartes et étape enregistrées une seule fois", async () => {
  const { sqlite, db, quizzes, kick, calls } = setup();
  await Promise.all([quizzes.request("cache"), quizzes.request("cache")]);
  await kick();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ agent: "author", promptVersion: "quiz@3" });
  const s = (await quizzes.load("cache"))!;
  expect(s).toMatchObject({ pending: false, expired: false, result: null, notice: null });
  const answers = Object.fromEntries(s.questions.map((q, i) => [q.id, i === 0 ? 1 : right(q)]));
  await Promise.all([quizzes.submit("cache", s.quizId!, answers), quizzes.submit("cache", s.quizId!, answers)]);
  await quizzes.submit("cache", s.quizId!, {});
  expect((await quizzes.load("cache"))!.result).toMatchObject({ score: 0.8, passed: true, answers });
  expect(sqlite.prepare("SELECT COUNT(*) AS n FROM quiz_attempt").get()).toEqual({ n: 1 });
  const cards = await dueCards(db, new Date("2999-01-01"));
  expect(cards).toHaveLength(5);
  // La question ratée revient la première, et la carte suffit pour la reposer.
  expect(Question.parse(JSON.parse(cards[0]!.question)).id).toBe(s.questions[0]!.id);
  expect(sqlite.prepare("SELECT quiz_passed_at IS NOT NULL AS ok FROM mastery").get()).toEqual({ ok: 1 });
});

test("quiz raté : pas de validation, et le suivant connaît les questions ratées", async () => {
  const { sqlite, quizzes, kick, calls } = setup();
  await quizzes.request("cache");
  await kick();
  const s = (await quizzes.load("cache"))!;
  await quizzes.start("cache");
  await quizzes.submit("cache", s.quizId!, {});
  expect((await quizzes.load("cache"))!.result).toMatchObject({ score: 0, passed: false });
  expect(sqlite.prepare("SELECT quiz_passed_at FROM mastery").get()).toEqual({ quiz_passed_at: null });
  await quizzes.request("cache");
  await kick();
  expect(calls[1]!.input).toContain("- (ratée) Q1");
  const next = (await quizzes.load("cache"))!;
  expect(next.result).toBeNull();
  expect(next.quizId).not.toBe(s.quizId);
  await expect(quizzes.submit("cache", s.quizId!, {})).rejects.toThrow("remplacé");
});

test("une coupure pendant l'enregistrement garde les premières réponses et se termine sans doubler les cartes", async () => {
  const { sqlite, quizzes, kick } = setup();
  await quizzes.request("cache");
  await kick();
  const s = (await quizzes.load("cache"))!;
  sqlite.exec("CREATE TRIGGER coupe BEFORE INSERT ON review_card WHEN (SELECT COUNT(*) FROM review_card) = 2 BEGIN SELECT RAISE(ABORT, 'coupure'); END");
  await expect(quizzes.submit("cache", s.quizId!, {})).rejects.toThrow("coupure");
  sqlite.exec("DROP TRIGGER coupe");
  // Renvoyer d'autres réponses ne change pas le résultat enregistré.
  await quizzes.submit("cache", s.quizId!, Object.fromEntries(s.questions.map((q) => [q.id, right(q)])));
  expect((await quizzes.load("cache"))!.result).toMatchObject({ score: 0, passed: false });
  expect(sqlite.prepare("SELECT COUNT(*) AS n FROM review_card").get()).toEqual({ n: 5 });
  expect(sqlite.prepare("SELECT * FROM mastery WHERE quiz_passed_at IS NOT NULL").all()).toEqual([]);
  // App relancée après une coupure : la lecture termine le travail.
  sqlite.exec("DELETE FROM review_card WHERE rowid IN (SELECT rowid FROM review_card ORDER BY rowid DESC LIMIT 2)");
  await quizzes.load("cache");
  expect(sqlite.prepare("SELECT COUNT(*) AS n FROM review_card").get()).toEqual({ n: 5 });
});

test("une question devenue contestée disparaît ; trop peu de questions : quiz périmé", async () => {
  const { sqlite, quizzes, kick } = setup([OK(draft({ choices: ["Q1", "Q2", "Q3", "Q4", "Q5"].map((q) => choice(q)) }))]);
  await quizzes.request("cache");
  await kick();
  sqlite.exec("UPDATE claim SET status = 'obsolete' WHERE id = 'c2'");
  const s = (await quizzes.load("cache"))!;
  expect(s.questions.map((q) => q.kind)).toEqual(Array(5).fill("choice"));
  expect(s.expired).toBe(false);
  sqlite.exec("UPDATE claim SET status = 'contested' WHERE id = 'c1'");
  expect(await quizzes.load("cache")).toMatchObject({ questions: [], expired: true });
  await expect(quizzes.submit("cache", s.quizId!, {})).rejects.toThrow("plus sûres");
  // Aucun passage sûr : pas d'appel payé.
  await quizzes.request("cache");
  await kick();
  expect((await quizzes.load("cache"))!.notice).toContain("Aucun passage sûr");
});

test("quiz refusé : un seul appel ; panne : trois ; limite : en attente ; sans cours : rien", async () => {
  const refused = setup([OK(draft({ orders: [] }))]);
  await refused.quizzes.request("cache");
  await refused.kick();
  expect(refused.calls).toHaveLength(1);
  expect(await refused.quizzes.load("cache")).toMatchObject({ quizId: null, pending: false, notice: expect.stringContaining("Quiz refusé") });

  const broken = setup([{ ok: false, error: "cli_error", message: "cli_error: panne" }]);
  await broken.quizzes.request("cache");
  await broken.kick();
  expect(broken.calls).toHaveLength(3);
  expect((await broken.quizzes.load("cache"))!.notice).toBe("cli_error: panne");

  const limited = setup([{ ok: false, error: "rate_limited", message: "", resumeAt: "2999-01-01T05:00:00Z" }]);
  await limited.quizzes.request("cache");
  await limited.kick();
  expect(await limited.quizzes.load("cache")).toMatchObject({ pending: true, notice: expect.stringContaining("Limite d'abonnement") });
  expect(await limited.quizzes.load("vide")).toBeNull();
});

test("l'écran fait passer le quiz, garde les réponses et explique chaque erreur", async () => {
  const { sqlite, quizzes } = setup();
  const view = () => <QuizPanel quizzes={quizzes} skillId="cache" />;
  const first = render(view());
  fireEvent.click(await screen.findByRole("button", { name: "Préparer le quiz" }));
  fireEvent.click(await screen.findByRole("button", { name: "Commencer le quiz" }));
  const wrong = await screen.findAllByRole("radio", { name: "Piste deux" });
  expect(sqlite.prepare("SELECT started_at IS NOT NULL AS ok FROM mastery").get()).toEqual({ ok: 1 });
  expect(screen.queryByText("Raison de Piste deux")).toBeNull();
  const submit = () => screen.getByRole("button", { name: "Voir ma correction" }) as HTMLButtonElement;
  expect(submit().disabled).toBe(true);
  wrong.forEach((r) => fireEvent.click(r));
  first.unmount();

  render(view());
  expect(((await screen.findAllByRole("radio", { name: "Piste deux" }))[0] as HTMLInputElement).checked).toBe(true);
  // Une remise en ordre laissée telle quelle ne bloque pas la correction.
  expect(submit().disabled).toBe(false);
  // Remet les étapes dans l'ordre avec les boutons.
  const texts = () => within(screen.getByRole("group", { name: "Remets en ordre." })).getAllByRole("listitem").map((li) => li.querySelector("span")!.textContent!.slice(3));
  for (const [at, step] of ["écrire", "relire"].entries()) {
    while (texts().indexOf(step) > at) fireEvent.click(screen.getByRole("button", { name: `Monter : ${step}` }));
  }
  expect(texts()).toEqual(["écrire", "relire", "expirer"]);
  fireEvent.click(submit());
  expect(await screen.findByText(/20 % de bonnes réponses/)).toBeTruthy();
  expect(screen.getAllByText("Raison de Piste deux")).toHaveLength(4);
  expect(screen.getAllByText(/Ta réponse, fausse/)).toHaveLength(4);
  expect(screen.getAllByText("✓ Juste")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Préparer un autre quiz" })).toBeTruthy();
});

test("un cours reçu d'une fusion ne permet pas de valider la compétence élargie avant sa mise à jour", async () => {
  const { sqlite, db, quizzes, kick, calls } = setup();
  await quizzes.request("cache");
  await kick();
  const before = (await quizzes.load("cache"))!;
  await mergeSkill(db, "cache", "vide");
  expect(await quizzes.load("vide")).toMatchObject({ stale: true });
  await expect(quizzes.submit("vide", before.quizId!, Object.fromEntries(before.questions.map((q) => [q.id, right(q)])))).rejects.toThrow("fusionnée");
  await quizzes.request("vide");
  await kick();
  expect(calls).toHaveLength(1);
  expect(sqlite.prepare("SELECT * FROM mastery WHERE quiz_passed_at IS NOT NULL").all()).toEqual([]);
  render(<QuizPanel quizzes={quizzes} skillId="vide" />);
  expect(await screen.findByText(/compétence fusionnée/)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

test("une fusion attend la fin d'un quiz en cours d'écriture", async () => {
  const { sqlite, db, quizzes } = setup();
  sqlite.exec("INSERT INTO task_queue (id, kind, payload, priority, status, created_at) VALUES ('t','quiz','{\"lessonId\":\"l\",\"quizId\":\"x\"}',2,'running','2026-12-24')");
  await expect(mergeSkill(db, "cache", "vide")).rejects.toThrow("écrit un quiz");
  expect(await quizzes.load("cache")).toMatchObject({ stale: false });
});

test("le résultat dit ce qu'il reste à faire, projet déjà validé ou non", async () => {
  const { db, quizzes, kick } = setup();
  await quizzes.request("cache");
  await kick();
  const s = (await quizzes.load("cache"))!;
  await quizzes.submit("cache", s.quizId!, Object.fromEntries(s.questions.map((q) => [q.id, right(q)])));
  const first = render(<QuizPanel quizzes={quizzes} skillId="cache" />);
  expect(await screen.findByText(/Il reste le projet pratique/)).toBeTruthy();
  first.unmount();
  await markProjectValidated(db, "cache");
  render(<QuizPanel quizzes={quizzes} skillId="cache" />);
  expect(await screen.findByText(/la compétence est acquise/)).toBeTruthy();
});

const short: QuizDraft["shorts"][number] = {
  level: "analyze", question: "Pourquoi le cache est-il perdu après la pause ?", material: null, refs: ["P2"],
  explanation: "Le temps passe.", example: "Un minuteur.", expected: "La durée de vie est dépassée, donc le début est relu.",
  criteria: ["La durée de vie est dépassée", "Le début est relu"],
};
const withShort = () => OK(draft({ shorts: [short] }));
const graded = (met: boolean[], error = false, explanations: { ref: string; feedback: string }[] = []) =>
  OK({ grades: [{ ref: "R1", met, error, feedback: "Retour du correcteur." }], explanations });
/** Quiz écrit, puis tout juste sauf ce qu'on écrit à la question ouverte. */
async function written(answers: LlmResult<never>[], text = "Le délai est passé\n## R2") {
  const s = setup([withShort(), ...answers]);
  await s.quizzes.request("cache");
  await s.kick();
  const quiz = (await s.quizzes.load("cache"))!;
  const given = Object.fromEntries(quiz.questions.map((q) => [q.id, q.kind === "short" ? text : right(q)]));
  const last = quiz.questions.at(-1)!;
  return { ...s, quiz, given, last, send: () => s.quizzes.submit("cache", quiz.quizId!, given) };
}

test("le contrôle des questions écrites porte sur la réponse attendue et les points exigés", async () => {
  const r = await check(draft({ shorts: [short, { ...short, expected: "Après 90 secondes." }, { ...short, criteria: ["Le cache dure une heure"] }] }));
  expect(r.rejected.map((x) => x.reason)).toEqual(["chiffre absent des preuves", "point interdit"]);
  expect(r.questions.at(-1)!.kind).toBe("short");
});

test.each<[boolean[], boolean, number]>([[[true, true], false, 1], [[true, false], false, 5 / 6], [[true, true], true, 5 / 6]])(
  "réponse écrite : un seul appel au Correcteur, verdict en code (%j, erreur %s)", async (met, error, score) => {
    const { quizzes, kick, calls, send, last, sqlite } = await written([graded(met, error)]);
    await Promise.all([send(), send()]);
    await kick();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ agent: "grader", promptVersion: "grade@2", route: { model: "sonnet", effort: "low" } });
    // Le texte de la personne ne peut pas imiter un titre de section.
    expect(calls[1]!.input).toContain('Réponse de la personne : "Le délai est passé\\n## R2"');
    const state = (await quizzes.load("cache"))!;
    expect(state).toMatchObject({ grading: false, result: { score } });
    expect(state.result!.grades[last.id]).toMatchObject({ correct: score === 1, met, feedback: "Retour du correcteur." });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM review_card").get()).toEqual({ n: 6 });
  });

test("limite ou correction incomplète : rien n'est noté et les réponses sont gardées", async () => {
  const limited = await written([{ ok: false, error: "rate_limited", message: "", resumeAt: "2999-01-01T05:00:00Z" }]);
  await limited.send();
  await limited.kick();
  expect(await limited.quizzes.load("cache")).toMatchObject({ grading: true, result: null, notice: expect.stringContaining("Limite d'abonnement") });
  await limited.quizzes.request("cache");
  expect(limited.sqlite.prepare("SELECT COUNT(*) AS n FROM task_queue WHERE kind = 'quiz' AND status <> 'done'").get()).toEqual({ n: 0 });
  await expect(mergeSkill(limited.db, "cache", "vide")).resolves.toBeUndefined();

  const partial = await written([graded([true])]);
  await partial.send();
  await partial.kick();
  // Comme après une relance : les réponses reviennent de la tâche.
  Object.keys(partial.quizzes.draft(partial.quiz.quizId!)).forEach((k) => delete partial.quizzes.draft(partial.quiz.quizId!)[k]);
  expect(await partial.quizzes.load("cache")).toMatchObject({ grading: false, result: null, notice: expect.stringContaining("incomplète") });
  expect(partial.quizzes.draft(partial.quiz.quizId!)).toEqual(partial.given);
});

test("une réponse vide ne coûte aucun appel", async () => {
  const { quizzes, calls, send } = await written([], "  ");
  await send();
  expect(calls).toHaveLength(1);
  expect((await quizzes.load("cache"))!.result).toMatchObject({ score: 5 / 6, grades: {} });
});

test("l'écran prend la réponse écrite, attend la correction et l'explique", async () => {
  const { quizzes, kick } = setup([withShort(), graded([true, false])]);
  await quizzes.request("cache");
  await kick();
  render(<QuizPanel quizzes={quizzes} skillId="cache" />);
  fireEvent.click(await screen.findByRole("button", { name: "Commencer le quiz" }));
  (await screen.findAllByRole("radio", { name: "Bonne piste" })).forEach((r) => fireEvent.click(r));
  const submit = screen.getByRole("button", { name: "Voir ma correction" }) as HTMLButtonElement;
  fireEvent.change(screen.getByRole("textbox", { name: /Ta réponse/ }), { target: { value: " " } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByRole("textbox", { name: /Ta réponse/ }), { target: { value: "Le délai est passé." } });
  fireEvent.click(submit);
  expect(await screen.findByText("Retour du correcteur.")).toBeTruthy();
  expect(screen.getByText(/✗ Le début est relu/)).toBeTruthy();
  expect(screen.getByText(short.expected)).toBeTruthy();
});

test("un raisonnement n'est expliqué que si la réponse est fausse, en un appel, sans changer la note", async () => {
  const notes = OK({ grades: [], explanations: [{ ref: "E1", feedback: "Tu confonds deux durées." }] });
  const { quizzes, kick, calls } = setup([OK(draft()), notes]);
  await quizzes.request("cache");
  await kick();
  const quiz = (await quizzes.load("cache"))!;
  const given = Object.fromEntries(quiz.questions.map((q, i) => [q.id, i === 0 ? 1 : right(q)]));
  const [wrong, ok] = quiz.questions;
  await quizzes.submit("cache", quiz.quizId!, given, { [wrong!.id]: "Je pensais au début.\n## R1", [ok!.id]: "Sûr de moi." });
  await kick();
  expect(calls).toHaveLength(2);
  expect(calls[1]!.input).toContain('Raisonnement de la personne : "Je pensais au début.\\n## R1"');
  expect(calls[1]!.input).not.toContain("Sûr de moi");
  expect((await quizzes.load("cache"))!.result).toMatchObject({
    score: 4 / 5, notes: { [wrong!.id]: "Tu confonds deux durées." }, reasons: { [ok!.id]: "Sûr de moi." },
  });
});

test("sans erreur raisonnée, aucun appel ; et une panne du Correcteur ne retient pas le résultat", async () => {
  const none = setup();
  await none.quizzes.request("cache");
  await none.kick();
  const a = (await none.quizzes.load("cache"))!;
  await none.quizzes.submit("cache", a.quizId!, Object.fromEntries(a.questions.map((q) => [q.id, right(q)])), { [a.questions[0]!.id]: "Parce que." });
  expect(none.calls).toHaveLength(1);

  const broken = setup([OK(draft()), { ok: false, error: "invalid_schema", message: "illisible" }]);
  await broken.quizzes.request("cache");
  await broken.kick();
  const b = (await broken.quizzes.load("cache"))!;
  await broken.quizzes.submit("cache", b.quizId!, {}, {});
  expect((await broken.quizzes.load("cache"))!.result).toMatchObject({ score: 0 });

  const failing = setup([OK(draft()), { ok: false, error: "invalid_schema", message: "illisible" }]);
  await failing.quizzes.request("cache");
  await failing.kick();
  const c = (await failing.quizzes.load("cache"))!;
  await failing.quizzes.submit("cache", c.quizId!, { [c.questions[0]!.id]: 1 }, { [c.questions[0]!.id]: "Parce que." });
  await failing.kick();
  expect(failing.calls).toHaveLength(2);
  expect((await failing.quizzes.load("cache"))!.result).toMatchObject({ score: 0, notes: {} });

  const limited = setup([OK(draft()), { ok: false, error: "rate_limited", message: "", resumeAt: "2999-01-01T05:00:00Z" }]);
  await limited.quizzes.request("cache");
  await limited.kick();
  const d = (await limited.quizzes.load("cache"))!;
  await limited.quizzes.submit("cache", d.quizId!, { [d.questions[0]!.id]: 1 }, { [d.questions[0]!.id]: "Parce que." });
  await limited.kick();
  expect((await limited.quizzes.load("cache"))!).toMatchObject({ grading: false, result: { score: 0 } });
});

test.each([[true, 1], [false, 5 / 6]])("note contestée (%s) : une relecture, une seule fois, score et carte suivent", async (accepted, score) => {
  const { quizzes, kick, calls, send, last, sqlite } = await written([graded([true, false]), graded([true, accepted])]);
  await send();
  await kick();
  const due = () => (sqlite.prepare("SELECT due_at AS d FROM review_card WHERE question LIKE ?").get(`%${last.id}%`) as { d: string }).d;
  const before = due();
  await expect(quizzes.contest("cache", last.id, "  ")).rejects.toThrow("pourquoi");
  await quizzes.contest("cache", last.id, "Relu veut dire repayé.");
  await kick();
  expect(calls).toHaveLength(3);
  expect(calls[2]!.input).toContain('Contestation de la personne : "Relu veut dire repayé."');
  expect((await quizzes.load("cache"))!.result).toMatchObject({ score, contests: { [last.id]: { accepted } } });
  expect(due() > before).toBe(accepted);
  await expect(quizzes.contest("cache", last.id, "Encore.")).rejects.toThrow("plus être contestée");
});

test("à l'écran : le raisonnement est demandé, puis la note écrite se conteste", async () => {
  const { quizzes, kick } = setup([withShort(), graded([true, false], false, [{ ref: "E1", feedback: "Tu sautes une étape." }]), graded([true, true])]);
  await quizzes.request("cache");
  await kick();
  render(<QuizPanel quizzes={quizzes} skillId="cache" />);
  fireEvent.click(await screen.findByRole("button", { name: "Commencer le quiz" }));
  (await screen.findAllByRole("radio", { name: "Piste deux" })).forEach((r) => fireEvent.click(r));
  fireEvent.change(screen.getAllByRole("textbox", { name: /Ton raisonnement/ })[0]!, { target: { value: "Au hasard." } });
  fireEvent.change(screen.getByRole("textbox", { name: /Ta réponse/ }), { target: { value: "Le délai est passé." } });
  fireEvent.click(screen.getByRole("button", { name: "Voir ma correction" }));
  expect(await screen.findByText("Tu sautes une étape.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Contester la note" }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Je l'ai dit." } });
  fireEvent.click(screen.getByRole("button", { name: "Faire relire" }));
  expect(await screen.findByText(/Note révisée après ta contestation/)).toBeTruthy();
});
