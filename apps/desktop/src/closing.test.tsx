// Fermer l'app : ce qui a été payé ou saisi se retrouve à la réouverture (docs/pr-fermeture.md).
import type { LlmRequest, LlmResult, Provider } from "@bbl/contracts";
import type { LinkProposals } from "@bbl/import";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { createClasser } from "./classer/runtime";
import type { Db } from "./queue/task-queue";
import { database as quizDatabase, draft, OK, setup } from "./quiz/quiz-fixtures";
import { QuizPanel } from "./quiz/QuizPanel";
import { DEFAULT_SETTINGS } from "./settings/agent-settings";
import { createLinkFinder } from "./tree/link-finder";

afterEach(cleanup);

/** Une « app » sur une base donnée : en ouvrir une seconde sur la même base, c'est relancer BBL. */
function open(db: Db, call: Provider["call"]) {
  return createClasser({
    db, provider: { id: "fake", status: async () => ({ ready: true, detail: "" }), call }, settings: () => DEFAULT_SETTINGS,
    workspace: { create: async () => null, read: async () => null, open: async () => {} }, extractPdf: async () => null,
    fetch: async (url) => ({ status: 200, finalUrl: url, body: "<p>The cache has a five minute lifetime by default.</p>" }),
    parseHtml: (html) => new DOMParser().parseFromString(html, "text/html"),
  });
}

const courseDraft = {
  objectives: ["Appliquer le cache", "Choisir un préfixe"], why: [{ text: "Tu paies moins cher.", refs: ["A1"], quote: null }],
  concept: [{ heading: "Le préfixe", passages: [{ text: "Le début est réutilisé.", refs: ["A1"], quote: null, example: "Consignes d'abord" }],
    analogy: { text: "Un livre rouvert.", limit: "Le cache expire." },
    figure: { kind: "steps", title: "Préfixe", caption: "Il reste.", refs: ["A1"], quote: null, nodes: ["Premier", "Suivant"].map((label) => ({ icon: "book", label, detail: null, everyday: "un marque-page", group: null })) } }],
  beforeAfter: [{ text: "Le début reste fixe.", refs: ["A1"], quote: null, before: "Tout change." }],
  pitfalls: [{ text: "Attendre vide le cache.", refs: ["A2"], quote: null }],
  essentials: [{ text: "Un préfixe stable.", refs: ["A1"], quote: null }, { text: "Cinq minutes.", refs: ["A2"], quote: null }, { text: "Pense à un marque-page.", refs: [], quote: null }],
};

test("fermée pendant la relecture d'un cours : le cours déjà payé est repris, sans nouvel appel à l'Auteur", async () => {
  const { db, sqlite } = quizDatabase();
  sqlite.exec("DELETE FROM lesson");
  const agents: string[] = [];
  const call = (verdict: LlmResult<never> | null) => async (req: LlmRequest<unknown>) => {
    agents.push(req.agent);
    if (req.agent === "author") return OK(courseDraft);
    // Null : la relecture ne répond jamais, l'app est fermée avant.
    return verdict ?? new Promise<never>(() => {});
  };
  const first = open(db, call(null) as Provider["call"]);
  await first.api.lessons.request("cache");
  await vi.waitFor(() => expect(agents).toEqual(["author", "pedagogy_verifier"]));

  const second = open(db, call(OK({ findings: [] })) as Provider["call"]);
  await second.queue.recover();
  await second.kick();
  expect(agents).toEqual(["author", "pedagogy_verifier", "pedagogy_verifier"]);
  expect((await second.api.lessons.load("cache"))!.course).not.toBeNull();
  expect(sqlite.prepare("SELECT json_extract(payload, '$.draft') AS d, status FROM task_queue").get()).toEqual({ d: null, status: "done" });
});

test("réponses et raisonnements d'un quiz commencé : retrouvés après la relance, effacés une fois corrigé", async () => {
  const first = setup();
  await first.quizzes.request("cache");
  await first.kick();
  const quizId = (await first.quizzes.load("cache"))!.quizId!;
  await first.quizzes.start("cache");
  render(<QuizPanel quizzes={first.quizzes} skillId="cache" />);
  fireEvent.click(await screen.findByRole("button", { name: "Commencer le quiz" }));
  fireEvent.click((await screen.findAllByRole("radio"))[0]!);
  fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "parce que" } });
  cleanup();

  const second = open(first.db, async () => OK(draft()));
  render(<QuizPanel quizzes={second.api.quizzes} skillId="cache" />);
  // Le quiz se rouvre tout seul sur la réponse cochée.
  await vi.waitFor(() => expect((screen.getAllByRole("radio")[0] as HTMLInputElement).checked).toBe(true));
  expect((screen.getAllByRole("textbox")[0] as HTMLTextAreaElement).value).toBe("parce que");

  const state = (await second.api.quizzes.load("cache"))!;
  const answers = Object.fromEntries(state.questions.map((q) => [q.id, q.kind === "choice" ? 0 : [0, 1, 2]]));
  await second.api.quizzes.submit("cache", quizId, answers);
  await vi.waitFor(() => expect(first.sqlite.prepare("SELECT count(*) AS n FROM app_setting").get()).toEqual({ n: 0 }));
});

test("réponse du Vérificateur web : retrouvée après la relance, sans repayer", async () => {
  const { db, sqlite } = quizDatabase();
  sqlite.exec("UPDATE claim SET product = 'Claude Code' WHERE id IN ('c2','c3'); INSERT INTO claim_relation VALUES ('c3','c2','contradicts',NULL)");
  let calls = 0;
  const call = (async () => (calls++, OK({ verdict: "unknown", url: "", quote: "", explanation: "Pas de page." }))) as Provider["call"];
  const first = open(db, call);
  const [conflict] = await first.api.conflicts();
  expect((await first.api.verify(conflict!)).status).toBe("inconclusive");

  const second = open(db, call);
  const [again] = await second.api.conflicts();
  expect(await second.api.verification(again!)).toMatchObject({ status: "inconclusive", explanation: "Pas de page." });
  expect(calls).toBe(1);
});

test("liens proposés : retrouvés après la relance, et un refus reste un refus", async () => {
  const kept = new Map<string, unknown>();
  const store = { read: async () => (kept.get("links") ?? null) as never, write: (v: unknown) => void kept.set("links", v) };
  const proposals = [{ fromId: "a", toId: "b", type: "neighbor" as const, why: "proches" }, { fromId: "a", toId: "c", type: "neighbor" as const, why: "liés" }];
  const propose = vi.fn(async () => ({ status: "done" as const, proposals }));
  const first = createLinkFinder(propose, async () => {}, store);
  await first.find();
  await first.ignore(proposals[0]!);

  const second = createLinkFinder(propose, async () => {}, store);
  await second.restore();
  expect(second.current()).toEqual({ status: "done", proposals: [proposals[1]] });
  expect(propose).toHaveBeenCalledTimes(1);
});


test.each(["pendant", "après"])("nouvelle recherche de liens en panne : les propositions déjà payées reviennent, sans la paire séparée %s", async (when) => {
  const kept = new Map<string, unknown>();
  const store = { read: async () => (kept.get("links") ?? null) as never, write: (v: unknown) => void kept.set("links", v) };
  const proposals = [{ fromId: "a", toId: "b", type: "neighbor" as const, why: "proches" }, { fromId: "a", toId: "c", type: "neighbor" as const, why: "liés" }];
  const propose = vi.fn(async (): Promise<LinkProposals> => ({ status: "error", message: "coupure" })).mockResolvedValueOnce({ status: "done", proposals });
  const finder = createLinkFinder(propose, async () => {}, store);
  await finder.find();
  const search = finder.find();
  if (when === "pendant") finder.drop("b", "a");
  await search;
  expect(finder.current()).toMatchObject({ status: "error" });
  if (when === "après") finder.drop("b", "a");
  // Ce que fait l'écran Arbre quand on y revient.
  await finder.restore();
  await vi.waitFor(() => expect(finder.current()).toEqual({ status: "done", proposals: [proposals[1]] }));
});
