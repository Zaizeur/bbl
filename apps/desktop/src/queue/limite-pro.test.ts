// @vitest-environment node
// Tests issus de l'audit du 22 déc. (B1b, B7) : chaîne provider → file avec la vraie réponse du CLI.
import { PRESETS } from "@bbl/contracts";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { z } from "zod";
import { ClaudeCodeProvider } from "../llm/claude-code-provider";
import { TaskQueue, type Db } from "./task-queue";

const migration = readFileSync(new URL("../../../../packages/contracts/migrations/001_init.sql", import.meta.url), "utf8");

function setup() {
  const s = new DatabaseSync(":memory:");
  s.exec(migration);
  const db: Db = { all: async (q, p) => s.prepare(q).all(...p) as never, run: async (q, p) => void s.prepare(q).run(...p) };
  return { s, db };
}

test("à la vraie limite Pro, la tâche attend l’heure de reprise au lieu d’échouer", async () => {
  const { s, db } = setup();
  // Ce que le cœur Rust rend désormais pour « You've hit your weekly limit · resets 5:28pm (UTC) ».
  const real = { error: "rate_limited: You've hit your weekly limit · resets 5:28pm (UTC)", resumeAt: "2026-12-23T17:28:00Z" };
  const provider = new ClaudeCodeProvider((async () => real) as never, { record: () => {} });
  const events: unknown[] = [];
  const q = new TaskQueue(db, (_n, d) => events.push(d), { now: () => Date.parse("2026-12-23T10:00:00Z") });
  q.on("import", async () => {
    const r = await provider.call({ agent: "extractor", promptVersion: "x", route: PRESETS.balanced.extractor, systemPrompt: "", input: "", schema: z.object({}) });
    if (r.ok) return { status: "done" };
    return r.error === "rate_limited" ? { status: "rate_limited", resumeAt: r.resumeAt } : { status: "failed", message: r.message };
  });
  await q.enqueue("import", {});
  await q.drain();
  expect({ paused: q.paused, ...(s.prepare("SELECT status, attempts FROM task_queue").get() as object) }).toEqual({ paused: true, status: "queued", attempts: 0 });
  expect(events).toEqual([{ reason: "rate_limit", resumeAt: "2026-12-23T17:28:00.000Z" }]);
});

test("une tâche sans traitement branché ne bloque pas les suivantes", async () => {
  const { db } = setup();
  const q = new TaskQueue(db, () => {});
  let done = 0;
  q.on("import", async () => (done++, { status: "done" }));
  await q.enqueue("grade", {});
  await q.enqueue("import", {});
  await q.drain();
  expect(done).toBe(1);
});

test("schéma épuisé côté CLI : pas de seconde relance", async () => {
  let calls = 0;
  const provider = new ClaudeCodeProvider((async () => (calls++, { error: "invalid_schema: Failed to provide valid structured output" })) as never, { record: () => {} });
  const r = await provider.call({ agent: "extractor", promptVersion: "x", route: PRESETS.balanced.extractor, systemPrompt: "", input: "", schema: z.object({}) });
  expect(!r.ok && r.error).toBe("invalid_schema");
  expect(calls).toBe(1);
});
