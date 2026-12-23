import Database from "@tauri-apps/plugin-sql";
import type { Db } from "../queue/task-queue";

/** Même URL que `DB_URL` côté Rust : la migration 001 est appliquée au premier chargement. */
export const DB_URL = "sqlite:bbl.db";

type SqlHandle = Pick<Database, "select" | "execute">;

/** Adapte une connexion tauri-plugin-sql à l'interface `Db` partagée (file, import, traces). */
export function wrapDb(handle: SqlHandle): Db {
  return {
    all: <T>(sql: string, params: (string | number | null)[]) => handle.select<T[]>(sql, params),
    run: async (sql, params) => {
      await handle.execute(sql, params);
    },
  };
}

let opening: Promise<Db> | null = null;

/** Ouvre (une seule fois) la base locale de l'app. */
export function openAppDb(load: (url: string) => Promise<SqlHandle> = (url) => Database.load(url)): Promise<Db> {
  opening ??= load(DB_URL).then(async (handle) => {
    await handle.execute("PRAGMA foreign_keys = ON", []);
    return wrapDb(handle);
  });
  return opening;
}
