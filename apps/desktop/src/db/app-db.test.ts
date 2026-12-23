import { expect, test, vi } from "vitest";
import { DB_URL, openAppDb } from "./app-db";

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
