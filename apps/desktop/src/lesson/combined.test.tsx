import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { COURSE, passage, setup } from "../quiz/quiz-fixtures";
import { planUpdate } from "./changes";
import type { Course } from "./course";
import { buildAuthorInput, loadDossier } from "./dossier";
import { LessonView } from "./LessonView";

afterEach(cleanup);

const withExample = (example: string): Course =>
  ({ ...COURSE, concept: [{ ...COURSE.concept[0]!, passages: [{ ...passage("Le début du prompt est réutilisé.", ["c1"]), example }] }] });

test("un exemple de code qui reprend un point devenu obsolète est masqué dans le cours et la vidéo", async () => {
  const { sqlite, db, lessons } = setup();
  const example = "cache:\n  note: a five minute lifetime";
  sqlite.prepare("UPDATE lesson SET course = ?").run(JSON.stringify(withExample(example)));
  const view = () => render(<LessonView lessons={lessons} skillId="cache" onSelect={() => {}} />);
  view();
  expect(await screen.findByText(/a five minute lifetime/, { selector: "pre" })).toBeTruthy();
  cleanup();
  sqlite.exec("UPDATE claim SET status = 'obsolete' WHERE id = 'c2'");
  view();
  expect(await screen.findByText(/Exemple masqué/)).toBeTruthy();
  expect(screen.getByText("Le début du prompt est réutilisé.", { exact: false })).toBeTruthy();
  expect(screen.queryByText(/a five minute lifetime/, { selector: "pre" })).toBeNull();

  const { buildVideoInput } = await import("../video/write");
  const d = (await loadDossier(db, "cache"))!;
  expect(buildVideoInput(withExample(example), d, null)).not.toContain("five minute lifetime");
  const { isSceneUnsafe } = await import("../video/videos");
  const scene = { act: "theory", kind: "example", heading: "h", items: [], figure: null, beats: [{ say: "x", item: null }], support: [{ claimIds: ["c1"], quote: null }] } as const;
  expect(isSceneUnsafe({ ...scene, items: [], beats: [], support: [], code: example }, d)).toBe(true);
  expect(isSceneUnsafe({ ...scene, items: [], beats: [], support: [], code: "cache: on" }, d)).toBe(false);
});

const many = (sqlite: ReturnType<typeof setup>["sqlite"], from: number, to: number, quote = (i: number) => `known quote number ${i}`) => {
  for (let i = from; i < to; i++) {
    sqlite.prepare("INSERT INTO claim (id, item_id, text, quote, sort) VALUES (?,'k',?,?,'fact')").run(`m${i}`, `Point numéro ${i}.`, quote(i));
    sqlite.prepare("INSERT INTO skill_claim (skill_id, claim_id) VALUES ('cache',?)").run(`m${i}`);
  }
};

test("cours d'avant, plafonné à 60 : la suite d'une source longue, lue depuis, est bien une nouveauté", async () => {
  const { sqlite, db } = setup();
  many(sqlite, 0, 61);
  const known = Array.from({ length: 61 }, (_, i) => `known quote number ${i}`).join("\n");
  sqlite.prepare("UPDATE knowledge_item SET text = ?").run(`${known}\n${"x ".repeat(31_000)}\nUn fait lu bien plus tard.`);
  many(sqlite, 61, 62, () => "Un fait lu bien plus tard.");
  const noted = Array.from({ length: 60 }, (_, i) => `m${i}`);
  const fresh = async (version: string) =>
    (await planUpdate(db, (await loadDossier(db, "cache"))!, COURSE, noted, version)).fresh.map((f) => f.id);
  expect(await fresh("author_course@1")).toEqual(["m61"]);
  // Un cours récent note tout ce qu'il connaît : 60 affirmations n'y est pas un plafond.
  expect(await fresh("author_course@3")).toEqual(expect.arrayContaining(["m60", "m61"]));
});

test("source lue par parties : l'Auteur reçoit le texte autour de chaque citation, pas seulement le début", async () => {
  const { sqlite, db } = setup();
  const filler = "Une phrase sans intérêt pour ce cours.\n".repeat(4_000);
  const code = "def envoyer(image):\n    if image:\n        return cache(image)";
  sqlite.prepare("UPDATE knowledge_item SET text = ?").run(`reuse a prefix\n${filler}\n${code}\n\na late quote to find\n${filler}`);
  many(sqlite, 0, 1, () => "a late quote to find");
  const input = buildAuthorInput((await loadDossier(db, "cache"))!);
  expect(input).toContain(code);
  expect(input).toContain("reuse a prefix\nUne phrase");
  expect(input.length).toBeLessThan(63_000);
  expect(input.length).toBeGreaterThan(50_000);
});
