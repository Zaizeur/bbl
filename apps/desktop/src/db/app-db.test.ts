import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { DB_URL, NewerDatabaseError, openAppDb, SCHEMA_VERSION } from "./app-db";

test("ouvre la base une seule fois, active les clés étrangères et adapte select/execute", async () => {
  const select = vi.fn(async () => [{ n: 1 }]);
  const execute = vi.fn(async () => ({ rowsAffected: 1 }));
  const load = vi.fn(async () => ({ select, execute }) as never);
  const [a, b] = await Promise.all([openAppDb(load), openAppDb(load)]);
  expect(a).toBe(b);
  expect(load).toHaveBeenCalledWith(DB_URL);
  expect(load).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith("PRAGMA foreign_keys = ON", []);
  expect(await a.all("SELECT 1 AS n WHERE ? = ?", [1, 1])).toEqual([{ n: 1 }]);
  await a.run("DELETE FROM task_queue WHERE id = ?", ["t1"]);
  expect(execute).toHaveBeenLastCalledWith("DELETE FROM task_queue WHERE id = ?", ["t1"]);
});

test("SCHEMA_VERSION suit les migrations", () => {
  expect(SCHEMA_VERSION).toBe(readdirSync(join(__dirname, "../../../../packages/contracts/migrations")).length);
});

test("une base plus récente que l'app est refusée en français, qu'elle vienne du greffon ou d'un rechargement", async () => {
  const refus = "migration 6 was previously applied but is missing in the resolved migrations";
  for (const load of [
    async () => { throw refus; },
    async () => ({ select: async () => [{ version: SCHEMA_VERSION + 1 }], execute: async () => ({}) }) as never,
  ]) {
    vi.resetModules();
    const fresh = await import("./app-db");
    const failed = await fresh.openAppDb(load).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(fresh.NewerDatabaseError);
    expect(String(failed)).toMatch(/^Ta base a été créée par une version plus récente de BBL/);
  }
  expect(new NewerDatabaseError().message).toContain("Mets BBL à jour");
});
