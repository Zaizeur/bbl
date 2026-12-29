// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, test } from "vitest";
import { TaskQueue, type Db, type HandlerResult } from "./task-queue";

const migration = readFileSync(new URL("../../../../packages/contracts/migrations/001_init.sql", import.meta.url), "utf8");

let clock: number;
let events: string[];
let sqlite: DatabaseSync;
let db: Db;
let ids: number;

beforeEach(() => {
  clock = Date.parse("2026-12-21T10:00:00Z");
  events = [];
  ids = 0;
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  db = {
    all: async (sql, p) => sqlite.prepare(sql).all(...p) as never,
    run: async (sql, p) => void sqlite.prepare(sql).run(...p),
  };
});

const queue = (capReached?: () => Promise<boolean>) =>
  new TaskQueue(db, (name, data) => events.push(`${name}${"resumeAt" in data ? ` ${data.resumeAt}` : ""}`), {
    now: () => clock,
    newId: () => `t${++ids}`,
    capReached,
  });
const status = (id: string) => (sqlite.prepare("SELECT status FROM task_queue WHERE id = ?").get(id) as { status: string }).status;

test("exécute par priorité : correction avant cours avant import", async () => {
  const q = queue();
  const order: string[] = [];
  for (const k of ["import", "lesson", "grade"] as const) {
    q.on(k, async () => (order.push(k), { status: "done" }));
    await q.enqueue(k, {});
  }
  expect(await q.drain()).toBe(3);
  expect(order).toEqual(["grade", "lesson", "import"]);
});

test("limite Pro : pause, puis reprise à l’heure donnée sans perdre la tâche", async () => {
  const q = queue();
  const results: HandlerResult[] = [{ status: "rate_limited", resumeAt: "2026-12-21T12:00:00Z" }, { status: "done" }];
  q.on("lesson", async () => results.shift()!);
  const id = await q.enqueue("lesson", { skillId: "s" });
  await q.runNext();
  expect(q.paused).toBe(true);
  expect(status(id)).toBe("queued");
  expect(await q.runNext()).toBe(false);
  clock = Date.parse("2026-12-21T12:00:01Z");
  expect(await q.runNext()).toBe(true);
  expect(status(id)).toBe("done");
  expect(events).toEqual(["queue.paused 2026-12-21T12:00:00.000Z", "queue.resumed"]);
});

test("sans heure de reprise : 15 min puis délai croissant", async () => {
  const q = queue();
  q.on("import", async () => ({ status: "rate_limited" }));
  await q.enqueue("import", {});
  await q.runNext();
  clock += 15 * 60_000;
  await q.runNext();
  expect(events.at(-1)).toBe(`queue.paused ${new Date(clock + 30 * 60_000).toISOString()}`);
});

test("une tâche coupée en cours est rejouée au démarrage", async () => {
  const q = queue();
  const id = await q.enqueue("quiz", {});
  sqlite.prepare("UPDATE task_queue SET status = 'running' WHERE id = ?").run(id);
  await q.recover();
  q.on("quiz", async () => ({ status: "done" }));
  await q.drain();
  expect(status(id)).toBe("done");
});

test("échec : 3 essais au plus", async () => {
  const q = queue();
  q.on("video", async () => ({ status: "failed", message: "x" }));
  const id = await q.enqueue("video", {});
  expect(await q.drain()).toBe(3);
  expect(status(id)).toBe("failed");
});

test("plafond volontaire : la file s’arrête et repart quand il est levé", async () => {
  let capped = true;
  const q = queue(async () => capped);
  q.on("import", async () => ({ status: "done" }));
  await q.enqueue("import", {});
  expect(await q.runNext()).toBe(false);
  capped = false;
  expect(await q.runNext()).toBe(true);
  expect(events).toEqual(["queue.paused", "queue.resumed"]);
});

test("l’utilisateur remonte une tâche en tête", async () => {
  const q = queue();
  const order: string[] = [];
  q.on("grade", async () => (order.push("grade"), { status: "done" }));
  q.on("import", async () => (order.push("import"), { status: "done" }));
  await q.enqueue("grade", {});
  await q.bump(await q.enqueue("import", {}));
  await q.drain();
  expect(order).toEqual(["import", "grade"]);
});

test("une tâche en plusieurs étapes laisse passer plus urgent et retrouve ses trois essais", async () => {
  const q = queue();
  const order: string[] = [];
  const steps: HandlerResult[] = [{ status: "failed", message: "x" }, { status: "more" }, { status: "failed", message: "x" }, { status: "failed", message: "x" }, { status: "done" }];
  q.on("classify", async () => {
    order.push("classify");
    if (order.length === 2) await q.enqueue("lesson", {});
    return steps.shift()!;
  });
  q.on("lesson", async () => (order.push("lesson"), { status: "done" }));
  const id = await q.enqueue("classify", {});
  await q.drain();
  expect(order).toEqual(["classify", "classify", "lesson", "classify", "classify", "classify"]);
  expect(status(id)).toBe("done");
});
