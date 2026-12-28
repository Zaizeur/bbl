import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Db } from "../queue/task-queue";
import { loadTree } from "../tree/tree-data";
import { addReviewCard, dueCards, markProjectValidated, markQuizPassed, markStarted, reviewCard } from "./repo";
import { retrievability, schedule } from "./schedule";

const DAY = 86_400_000;
const T0 = new Date("2026-12-24T08:00:00.000Z");
const days = (from: Date, to: string) => (Date.parse(to) - from.getTime()) / DAY;

test("l’échéance est l’instant où le rappel tombe à 90 %", () => {
  const card = schedule(null, "good", T0);
  expect(days(T0, card.dueAt)).toBeCloseTo(card.stability, 5);
  expect(retrievability(card, T0)).toBeCloseTo(1, 5);
  expect(retrievability(card, new Date(card.dueAt))).toBeCloseTo(0.9, 5);
  expect(retrievability(card, new Date(Date.parse(card.dueAt) + 30 * DAY))).toBeLessThan(0.9);
});

test("les réussites espacent les révisions, un oubli les rapproche", () => {
  const first = schedule(null, "good", T0);
  const later = new Date(first.dueAt);
  const second = schedule(first, "good", later);
  expect(second.stability).toBeGreaterThan(first.stability * 2);
  expect(second.lapses).toBe(0);
  const forgotten = schedule(second, "again", new Date(second.dueAt));
  expect(forgotten.stability).toBeLessThan(second.stability);
  expect(forgotten.lapses).toBe(1);
  const [hard, good, easy] = (["hard", "good", "easy"] as const).map((g) => schedule(first, g, later).stability);
  expect(hard).toBeLessThan(good!);
  expect(good).toBeLessThan(easy!);
});

function database(): Db {
  const sqlite = new DatabaseSync(":memory:");
  for (const name of ["001_init.sql", "002_relevance_reason.sql"])
    sqlite.exec(readFileSync(join(__dirname, "../../../../packages/contracts/migrations", name), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec("INSERT INTO skill (id, slug, title, typology, level) VALUES ('s1','s1','S','prompting','beginner')");
  sqlite.exec(`INSERT INTO source (id, kind, trust_level) VALUES ('so','manual','C');
    INSERT INTO knowledge_item (id, source_id, title, imported_at, text) VALUES ('k','so','t','x','t');
    INSERT INTO claim (id, item_id, text, quote, sort) VALUES ('c','k','c','c','fact');
    INSERT INTO skill_claim (skill_id, claim_id) VALUES ('s1','c')`);
  return {
    all: async <T,>(sql: string, params: (string | number | null)[]) => sqlite.prepare(sql).all(...params) as T[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...params),
  };
}

test("acquise après quiz ET projet, jaune quand une révision est due, verte après révision", async () => {
  const db = database();
  const diode = async (now: Date) => (await loadTree(db, now)).skills[0]!.diode;
  expect(await diode(T0)).toBe("grey");
  await markStarted(db, "s1", T0);
  expect(await diode(T0)).toBe("blue");
  await markQuizPassed(db, "s1", T0);
  const card = await addReviewCard(db, { skillId: "s1", question: "?", grade: "good" }, T0);
  expect(await diode(new Date(card.dueAt))).toBe("blue");
  await markProjectValidated(db, "s1", T0);
  expect(await diode(T0)).toBe("green");

  const due = new Date(card.dueAt);
  expect(await dueCards(db, new Date(due.getTime() - 1))).toEqual([]);
  expect((await dueCards(db, due)).map((c) => c.id)).toEqual([card.id]);
  expect(await diode(due)).toBe("yellow");

  const reviewed = await reviewCard(db, card.id, "good", due);
  expect(await dueCards(db, due)).toEqual([]);
  expect(await diode(due)).toBe("green");
  expect(Date.parse(reviewed.dueAt)).toBeGreaterThan(due.getTime());
});

test("garde la première date de chaque étape, même franchie avant d’être commencée", async () => {
  const db = database();
  await markProjectValidated(db, "s1", T0);
  await markProjectValidated(db, "s1", new Date(T0.getTime() + DAY));
  await markStarted(db, "s1", new Date(T0.getTime() + DAY));
  expect(await db.all("SELECT started_at, quiz_passed_at, project_validated_at FROM mastery", []))
    .toEqual([{ started_at: T0.toISOString(), quiz_passed_at: null, project_validated_at: T0.toISOString() }]);
});

test("refuse une carte inconnue", async () => {
  await expect(reviewCard(database(), "absente", "good", T0)).rejects.toThrow("introuvable");
});
