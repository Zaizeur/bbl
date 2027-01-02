import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LlmRequest, LlmResult, Provider } from "@bbl/contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { createClasser } from "../classer/runtime";
import type { Course } from "../lesson/course";
import { loadDossier } from "../lesson/dossier";
import type { Project } from "../practice/project";
import type { Db } from "../queue/task-queue";
import { DEFAULT_SETTINGS } from "../settings/agent-settings";
import { mergeSkill } from "../tree/skill-edit";
import { VideoPanel } from "./VideoPanel";
import { buildVideoInput, checkVideo, type VideoDraft } from "./write";

afterEach(cleanup);

const passage = (text: string, claimIds: string[], example: string | null = null) => ({ text, claimIds, quote: null, example, before: null });
const node = (label: string) => ({ icon: "book" as const, label, detail: null, everyday: null, group: null });
const COURSE: Course = {
  objectives: ["Appliquer le cache"], why: [passage("Une transition sans preuve.", [])],
  concept: [{
    heading: "Le préfixe", analogy: { text: "Un livre rouvert à la bonne page.", limit: "Le cache expire." },
    figure: { kind: "steps", title: "Un préfixe réutilisé", nodes: [node("Premier appel"), node("Appel suivant")], caption: "Le début ne change pas.", claimIds: ["c1"], quote: null },
    passages: [passage("Le début du prompt est réutilisé.", ["c1"], "consignes\n  puis question")],
  }],
  beforeAfter: [], pitfalls: [passage("Après cinq minutes, le cache est vide.", ["c2"])], essentials: [],
};
const PROJECT = {
  title: "Mesurer ton cache", objective: "À la fin, tu compares 12 appels.", scenario: "Ton équipe paie trop cher.", minutes: 30,
  criteria: [], starter: [], reference: [], testbed: null, steps: [{ title: "Lance deux appels", instruction: "Garde le même début.", claimIds: [] }],
} as unknown as Project;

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

type SceneDraft = VideoDraft["scenes"][number];
const item = (label: string) => ({ icon: "book" as const, label, detail: null });
const scene = (over: Partial<SceneDraft> = {}): SceneDraft => ({
  act: "theory", kind: "points", heading: "À retenir", figure: null, example: null, items: [item("Le début est réutilisé")],
  beats: [{ say: "Le début du prompt est réutilisé.", item: 1 }], refs: ["P1"], ...over,
});
const draft = (...extra: SceneDraft[]): VideoDraft => ({
  scenes: [
    scene({ kind: "title", heading: "Le cache", refs: [] }),
    scene({ act: "practice", kind: "steps", heading: "Ton premier essai", refs: [], beats: [{ say: "Lance deux appels.", item: 1 }] }),
    scene({ kind: "figure", heading: "Le mécanisme", figure: "F1", items: [], refs: [], beats: [{ say: "Un premier appel.", item: 1 }, { say: "Puis un autre.", item: 2 }, { say: "Le début ne change pas.", item: 9 }] }),
    scene({ kind: "example", heading: "Un cas", example: "P1" }),
    scene({ kind: "callout", heading: "Attention", refs: ["P2"], beats: [{ say: "Après cinq minutes, il est vide.", item: 1 }] }),
    ...extra,
  ],
});
const OK = (value: unknown): LlmResult<never> =>
  ({ ok: true, value: value as never, attempts: 1, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, durationMs: 1, model: "claude-sonnet-5-6" } });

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
  return { sqlite, db, calls, kick: classer.kick, videos: classer.api.videos };
}
const check = async (d: VideoDraft, project: Project | null = null) => checkVideo(d, COURSE, (await loadDossier(database().db, "cache"))!, project);

test("l'entrée donne passages, schémas, analogies, projet et points interdits", async () => {
  const d = (await loadDossier(database().db, "cache"))!;
  const input = buildVideoInput(COURSE, d, PROJECT);
  expect(input).toContain("P1 Le début du prompt est réutilisé.\n   a un exemple : consignes puis question");
  expect(input).toContain("P2 [à tester] Piège à éviter : Après cinq minutes");
  expect(input).toContain("F1 (Le préfixe) Un préfixe réutilisé. Éléments : 1. Premier appel ; 2. Appel suivant.");
  expect(input).toContain("Un livre rouvert");
  expect(input).toContain("Étape 1 : Lance deux appels.");
  expect(input).toContain("## Points interdits\n- Le cache dure une heure.");
  expect(input).not.toContain("transition");
  expect(buildVideoInput(COURSE, d, null)).toContain("aucun pour l'instant");
});

test("recopie schéma et exemple du cours, garde leurs preuves, met la pratique à la fin", async () => {
  const { scenes, rejected, refusal } = await check(draft());
  expect({ rejected, refusal }).toEqual({ rejected: [], refusal: null });
  expect(scenes.map((s) => s.kind)).toEqual(["title", "figure", "example", "callout", "steps"]);
  expect(scenes[1]).toMatchObject({ figure: { title: "Un préfixe réutilisé" }, support: [{ claimIds: ["c1"] }] });
  // Rang compté depuis 0 ; un élément qui n'existe pas n'est pas montré.
  expect(scenes[1]!.beats.map((b) => b.item)).toEqual([0, 1, null]);
  expect(scenes[2]).toMatchObject({ code: "consignes\n  puis question", support: [{ claimIds: ["c1"] }] });
});

test("la vidéo ne reprend pas un schéma que le Vérificateur n'a pas confirmé", async () => {
  const course = { ...COURSE, concept: COURSE.concept.map((c) => ({ ...c, figure: c.figure && { ...c.figure, doubt: true } })) };
  expect(buildVideoInput(course, (await loadDossier(database().db, "cache"))!, null)).not.toContain("F1 (");
});

test.each<[string, Partial<SceneDraft>]>([
  ["preuve introuvable", { refs: ["P9"] }],
  ["aucune preuve", { refs: [] }],
  ["schéma introuvable", { kind: "figure", figure: "F4" }],
  ["exemple introuvable", { kind: "example", example: "P2" }],
  ["comparaison sans ses deux côtés", { kind: "compare" }],
  ["scène vide", { items: [] }],
  ["chiffre absent des preuves", { beats: [{ say: "Tu paies 90 % de moins.", item: 1 }] }],
  ["chiffre absent des preuves", { items: [item("Un gain de 40 %")] }],
  ["point interdit", { refs: ["P2"], beats: [{ say: "Le cache dure une heure.", item: 1 }] }],
])("retire une scène : %s", async (reason, over) => {
  const { scenes, rejected, refusal } = await check(draft(scene({ heading: "Douteuse", ...over })));
  expect(rejected).toEqual([{ heading: "Douteuse", reason }]);
  expect(scenes).toHaveLength(5);
  expect(refusal).toBeNull();
});

test("un chiffre du mini-projet est permis dans la pratique seulement", async () => {
  const say = { beats: [{ say: "Tu vas comparer 12 appels.", item: 1 }] };
  expect((await check(draft(scene({ act: "practice", ...say })), PROJECT)).rejected).toEqual([]);
  expect((await check(draft(scene(say)), PROJECT)).rejected).toHaveLength(1);
});

test("« 11,3K » dans le cours peut se dire « 11 300 », pas un autre chiffre", async () => {
  const course = { ...COURSE, concept: COURSE.concept.map((c) => ({ ...c, passages: c.passages.map((p) => ({ ...p, text: `${p.text} Soit 11,3K tokens.` })) })) };
  const say = (text: string) => draft(scene({ beats: [{ say: text, item: 1 }] }));
  const d = (await loadDossier(database().db, "cache"))!;
  expect(checkVideo(say("Il démarre à 11 300 tokens."), course, d, null).rejected).toEqual([]);
  expect(checkVideo(say("Il démarre à 11 000 tokens."), course, d, null).rejected).toHaveLength(1);
});

test("refuse une vidéo trop trouée, sans appui ou sans pratique", async () => {
  const bad = scene({ refs: ["P9"] });
  expect((await check(draft(bad, bad, bad))).refusal).toContain("3 scènes sur 8");
  expect((await check({ scenes: draft().scenes.slice(0, 2) })).refusal).toContain("pas assez sur ton cours");
  expect((await check({ scenes: draft().scenes.filter((s) => s.act === "theory") })).refusal).toContain("préparation à la pratique");
});

test("une vidéo demandée est écrite une seule fois et enregistrée avec le cours", async () => {
  const { sqlite, videos, kick, calls } = setup();
  await Promise.all([videos.request("cache"), videos.request("cache")]);
  await kick();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ agent: "author", promptVersion: "video@1" });
  expect(await videos.load("cache")).toMatchObject({ pending: false, notice: null, expired: false, removed: 0, scenes: { length: 5 } });
  // Une tâche rejouée après une coupure ne paie pas un second appel.
  sqlite.exec("UPDATE task_queue SET status = 'queued'");
  await kick();
  expect(calls).toHaveLength(1);
  expect(await videos.load("vide")).toBeNull();
});

test("refus, panne et limite d'abonnement sont annoncés", async () => {
  const refused = setup([OK({ scenes: draft().scenes.slice(0, 2) })]);
  await refused.videos.request("cache");
  await refused.kick();
  expect(refused.calls).toHaveLength(1);
  expect(await refused.videos.load("cache")).toMatchObject({ videoId: null, notice: expect.stringContaining("Vidéo refusée") });

  const broken = setup([{ ok: false, error: "cli_error", message: "panne" }]);
  await broken.videos.request("cache");
  await broken.kick();
  expect(await broken.videos.load("cache")).toMatchObject({ pending: false, notice: "panne" });

  const limited = setup([{ ok: false, error: "rate_limited", message: "", resumeAt: "2999-01-01T05:00:00Z" }]);
  await limited.videos.request("cache");
  await limited.kick();
  expect(await limited.videos.load("cache")).toMatchObject({ pending: true, notice: expect.stringContaining("Limite d'abonnement") });
});

test("une scène dont la source devient contestée disparaît, puis la vidéo expire", async () => {
  const { sqlite, videos, kick } = setup();
  await videos.request("cache");
  await kick();
  sqlite.exec("UPDATE claim SET status = 'contested' WHERE id = 'c2'");
  expect(await videos.load("cache")).toMatchObject({ removed: 1, expired: false });
  sqlite.exec("UPDATE claim SET status = 'contested' WHERE id = 'c1'");
  expect(await videos.load("cache")).toMatchObject({ expired: true });
});

test("fusionner une compétence attend la fin de l'écriture de sa vidéo", async () => {
  const { sqlite, db, videos } = setup();
  await videos.request("cache");
  sqlite.exec("UPDATE task_queue SET status = 'running'");
  await expect(mergeSkill(db, "cache", "vide")).rejects.toThrow("une vidéo");
});

test("l'écran crée la vidéo, cite ses sources et garde sa place quand la file bouge", async () => {
  const { videos, kick } = setup();
  let notify = () => {};
  const watched = { ...videos, subscribe: (l: () => void) => { notify = l; return videos.subscribe(l); } };
  const said: string[] = [];
  render(<VideoPanel videos={watched} skillId="cache" loadSpeaker={async () => ({ speak: (t) => { said.push(t); return () => {}; } })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Créer la vidéo" }));
  await kick();
  fireEvent.click(await screen.findByRole("button", { name: "4. Attention" }));
  expect(screen.getByText("Source : Guide · exemple.dev")).toBeTruthy();
  expect(screen.getByText("À tester")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Lire" }));
  notify();
  await new Promise((r) => setTimeout(r, 30));
  expect(said).toEqual(["Après cinq minutes, il est vide."]);
  expect(screen.getByRole("button", { name: "Refaire la vidéo" })).toBeTruthy();
});

test("cours dont plus aucun passage n'est sûr : aucun appel, même si une autre affirmation l'est", async () => {
  const { sqlite, videos, kick, calls } = setup();
  sqlite.exec("UPDATE claim SET status = CASE id WHEN 'c3' THEN 'current' ELSE 'contested' END");
  await videos.request("cache");
  await kick();
  expect(calls).toHaveLength(0);
  expect((await videos.load("cache"))!.notice).toContain("mets-le à jour");
});

test("une scène remplacée par une autre se voit à nombre égal, et une panne de lecture s'efface", async () => {
  const { videos, kick } = setup();
  await videos.request("cache");
  await kick();
  const state = (await videos.load("cache"))!;
  let next: () => Promise<typeof state> = async () => ({ ...state, scenes: state.scenes.slice(0, 1) });
  let notify = () => {};
  render(<VideoPanel videos={{ ...videos, load: () => next(), subscribe: (l) => { notify = l; return () => {}; } }} skillId="cache" loadSpeaker={async () => null} />);
  await screen.findByRole("button", { name: "1. Le cache" });
  next = async () => { throw new Error("base occupée"); };
  notify();
  expect((await screen.findByRole("alert")).textContent).toContain("base occupée");
  next = async () => ({ ...state, scenes: state.scenes.slice(1, 2) });
  notify();
  expect(await screen.findByRole("button", { name: "1. Le mécanisme" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
