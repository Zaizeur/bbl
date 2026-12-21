import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { z } from "zod";
import { DIODES, PRESETS, computeDiode, type ClaimStatus } from "@bbl/contracts";
import { DEMO_RECALL, DEMO_SKILLS, FakeProvider, seedDemo } from "./index";

const migration = readFileSync(new URL("../../contracts/migrations/001_init.sql", import.meta.url), "utf8");

function demoDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(migration);
  seedDemo({ run: (sql, params) => void db.prepare(sql).run(...params) });
  return db;
}

test("la base de démo a 30 compétences et les 6 couleurs de diode, calculées depuis la base", () => {
  const db = demoDb();
  const skills = db.prepare("SELECT id, slug FROM skill").all() as { id: string; slug: string }[];
  expect(skills).toHaveLength(30);
  const seen = new Set<string>();
  for (const { id, slug } of skills) {
    const m = db.prepare("SELECT started_at, quiz_passed_at, project_validated_at FROM mastery WHERE skill_id = ?").get(id) as Record<string, string | null>;
    const claims = db.prepare("SELECT c.status, sc.weight FROM claim c JOIN skill_claim sc ON sc.claim_id = c.id WHERE sc.skill_id = ?")
      .all(id) as { status: ClaimStatus; weight: number }[];
    const diode = computeDiode({
      mastery: { skillId: id, startedAt: m.started_at ?? null, quizPassedAt: m.quiz_passed_at ?? null, projectValidatedAt: m.project_validated_at ?? null },
      claims,
      retrievability: DEMO_RECALL.get(id) ?? null,
    });
    expect(diode, slug).toBe(DEMO_SKILLS.find((s) => s[0] === slug)![3]);
    seen.add(diode);
  }
  expect([...seen].sort()).toEqual([...DIODES].sort());
});

test("les arêtes pointent vers des compétences existantes", () => {
  const db = demoDb();
  const orphans = db.prepare("SELECT COUNT(*) AS n FROM skill_edge e LEFT JOIN skill s ON s.id = e.to_id WHERE s.id IS NULL").get() as { n: number };
  expect(orphans.n).toBe(0);
});

const Summary = z.object({ summary: z.string() });
const req = (input: string) => ({ agent: "extractor" as const, promptVersion: "v1", route: PRESETS.balanced.extractor, systemPrompt: "", input, schema: Summary });

test("FakeProvider rejoue une réponse enregistrée et valide le schéma", async () => {
  const p = new FakeProvider([{ agent: "extractor", promptVersion: "v1", input: "a", output: { summary: "ok" } }]);
  const r = await p.call(req("a"));
  expect(r.ok && r.value.summary).toBe("ok");
  expect((await p.call(req("inconnu"))).ok).toBe(false);
  p.record({ agent: "extractor", promptVersion: "v1", input: "b", output: { wrong: 1 } });
  const bad = await p.call(req("b"));
  expect(!bad.ok && bad.error).toBe("invalid_schema");
});

test("FakeProvider simule la limite d'abonnement", async () => {
  const p = new FakeProvider([{ agent: "extractor", promptVersion: "v1", input: "a", output: { summary: "ok" } }], { rateLimitAfter: 1 });
  expect((await p.call(req("a"))).ok).toBe(true);
  const r = await p.call(req("a"));
  expect(!r.ok && r.error).toBe("rate_limited");
});
