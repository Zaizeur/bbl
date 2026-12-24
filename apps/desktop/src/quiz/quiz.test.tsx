import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LlmRequest, LlmResult, Provider } from "@bbl/contracts";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { createClasser } from "../classer/runtime";
import type { Course } from "../lesson/course";
import { loadDossier } from "../lesson/dossier";
import { dueCards, markProjectValidated } from "../mastery/repo";
import type { Db } from "../queue/task-queue";
import { mergeSkill } from "../tree/skill-edit";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import { buildQuizInput, checkQuiz, displayOrder, echoesExcluded, isCorrect, Question, type QuizDraft } from "./quiz";
import { QuizPanel } from "./QuizPanel";

afterEach(cleanup);

const passage = (text: string, claimIds: string[]) => ({ text, claimIds, quote: null, example: null, before: null });
const COURSE: Course = {
  objectives: ["Appliquer le cache"], why: [passage("Une transition sans preuve.", [])],
  concept: [{ heading: "Le préfixe", analogy: { text: "a", limit: "b" }, figure: null, passages: [passage("Le début du prompt est réutilisé.", ["c1"])] }],
  beforeAfter: [], pitfalls: [passage("Après cinq minutes, le cache est vide.", ["c2"])], essentials: [],
};

function database() {
  const sqlite = new DatabaseSync(":memory:");
  for (const m of ["001_init.sql", "002_relevance_reason.sql", "003_practice.sql"]) sqlite.exec(readFileSync(join(__dirname, "../../../../packages/contracts/migrations", m), "utf8"));
  const db: Db = {
    all: async <T,>(sql: string, params: (string | number | null)[]) => sqlite.prepare(sql).all(...params) as T[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...params),
  };
  sqlite.exec(`
    INSERT INTO source (id, kind, domain, trust_level) VALUES ('s','manual','exemple.dev','C');
    INSERT INTO skill (id, slug, title, typology, level) VALUES ('cache','cache','Cache de prompt','models','beginner'), ('vide','vide','Sans cours','models','beginner');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('k','s','Guide','2026-12-20T10:00:00Z','texte','classified');
    INSERT INTO claim (id, item_id, text, quote, sort, status) VALUES
      ('c1','k','Le cache réutilise un préfixe.','reuse a prefix','fact','current'),
      ('c2','k','Le cache dure cinq minutes.','a five minute lifetime','practice','to_test'),
      ('c3','k','Le cache dure une heure.','lasts one hour','fact','contested');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache','c1'), ('cache','c2'), ('cache','c3');`);
  sqlite.prepare("INSERT INTO lesson (id, skill_id, version, course, claim_ids, prompt_version, model) VALUES ('l','cache',1,?,'[\"c1\",\"c2\"]','p','m')").run(JSON.stringify(COURSE));
  return { sqlite, db };
}

type Choice = QuizDraft["choices"][number];
const option = (text: string, correct = false) => ({ text, correct, why: `Raison de ${text}` });
const choice = (question: string, over: Partial<Choice> = {}): Choice => ({
  level: "apply", question, material: null, refs: ["P1"], explanation: "Le préfixe est relu.", example: "Un marque-page.",
  options: [option("Bonne piste", true), option("Piste deux"), option("Piste trois"), option("Piste quatre")], ...over,
});
const order: QuizDraft["orders"][number] = {
  level: "analyze", question: "Remets en ordre.", material: null, refs: ["P2"], explanation: "Le temps passe.", example: "Un minuteur.",
  steps: ["écrire", "relire", "expirer"].map((text) => ({ text, why: `Place de ${text}` })),
};
const draft = (over: Partial<QuizDraft> = {}): QuizDraft => ({ choices: ["Q1", "Q2", "Q3", "Q4"].map((q) => choice(q)), orders: [order], shorts: [], ...over });
const OK = (value: unknown): LlmResult<never> => ({ ok: true, value: value as never, attempts: 1,
  usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, durationMs: 1, model: "claude-sonnet-5-6" } });

function setup(answers: LlmResult<never>[] = [OK(draft())]) {
  const { sqlite, db } = database();
  const calls: LlmRequest<unknown>[] = [];
  const provider: Provider = {
    id: "fake", status: async () => ({ ready: true, detail: "" }),
    call: async (req) => {
      calls.push(req as LlmRequest<unknown>);
      return answers[Math.min(calls.length, answers.length) - 1]!;
    },
  };
  const classer = createClasser({
    db, provider, settings: () => DEFAULT_SETTINGS, workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
    fetch: async () => { throw new Error("hors ligne"); }, parseHtml: () => document,
  });
  return { sqlite, db, calls, kick: classer.kick, quizzes: classer.api.quizzes };
}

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
const graded = (met: boolean[], error = false) => OK({ grades: [{ ref: "R1", met, error, feedback: "Retour du correcteur." }] });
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
    expect(calls[1]).toMatchObject({ agent: "grader", promptVersion: "grade@1", route: { model: "haiku", effort: "low" } });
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
  fireEvent.change(screen.getByRole("textbox"), { target: { value: " " } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Le délai est passé." } });
  fireEvent.click(submit);
  expect(await screen.findByText("Retour du correcteur.")).toBeTruthy();
  expect(screen.getByText(/✗ Le début est relu/)).toBeTruthy();
  expect(screen.getByText(short.expected)).toBeTruthy();
});
