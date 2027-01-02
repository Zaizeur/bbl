import { expect, test } from "vitest";
import { database } from "../quiz/quiz-fixtures";
import { loadIndex, locate, search, snippet } from "./engine";

const PHRASE = "Le cache du prompt évite de relire le même préfixe. ";

test("un PDF de 500 pages ne fige pas la recherche", () => {
  const body = `${PHRASE.repeat(6_000)}Une aiguille ici.`;
  const start = performance.now();
  expect(snippet(body, "AIGUILLE")).toContain("Une aiguille ici.");
  expect(body.slice(...locate(body, "une  aiguille")!)).toBe("Une aiguille");
  expect(performance.now() - start).toBeLessThan(1000);
});

test("un extrait est retrouvé même à cheval sur deux morceaux, et jusqu'au dernier caractère", () => {
  for (let pad = 4_080; pad < 4_100; pad++) {
    const text = `${"é".repeat(pad)}  Œuvre   d’été`;
    expect(text.slice(...locate(text, "oeuvre d'ete")!)).toBe("Œuvre   d’été");
  }
  expect(locate("abc", "abd")).toBeNull();
});

test("tirets et guillemets typographiques ne cachent pas un extrait", () => {
  const text = "On dit “always — never” ici.";
  expect(text.slice(...locate(text, '"always - never"')!)).toBe("“always — never”");
});

test("l'analogie que le cours masque, une fois sa partie remplacée, n'est pas proposée", async () => {
  const { sqlite, db } = database();
  const [lesson] = sqlite.prepare("SELECT course FROM lesson").all() as { course: string }[];
  const course = JSON.parse(lesson!.course);
  course.concept[0].analogy.text = "Un four préchauffé.";
  const save = () => sqlite.prepare("UPDATE lesson SET course = ?").run(JSON.stringify(course));
  save();
  const hits = async () => search((await loadIndex(db)).entries, "four préchauffé").length;
  expect(await hits()).toBe(1);
  course.concept[0].passages[0].was = { text: "Avant.", claimIds: ["c3"], quote: null, example: null, before: null };
  save();
  expect(await hits()).toBe(0);
});

test("une source longue en cours de lecture n'est pas dite sans affirmation", async () => {
  const { sqlite, db } = database();
  sqlite.exec("INSERT INTO knowledge_item (id, source_id, title, imported_at, text, status) VALUES ('n','s','Livre','2026-12-28','texte','pending')");
  expect((await loadIndex(db)).sources.get("n")!.freshness.label).toBe("Pas encore analysée");
});
