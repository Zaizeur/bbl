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

/** Numéro de la dernière migration de cette version (un test le compare aux fichiers). */
export const SCHEMA_VERSION = 5;

export class NewerDatabaseError extends Error {
  override name = "NewerDatabaseError";
  constructor() {
    super("Ta base a été créée par une version plus récente de BBL que celle-ci. Mets BBL à jour (Réglages, ou en installant la dernière version). "
      + "Pour rester sur cette version, restaure dans les Réglages une sauvegarde faite avec elle. Ta base n’a pas été modifiée.");
  }
  override toString() {
    return this.message;
  }
}

/** Refus de SQLite quand la base connaît une migration que l'app n'a pas. */
const NEWER = /migration \d+ was previously applied but is missing/i;

let opening: Promise<Db> | null = null;

/** Ouvre (une seule fois) la base locale de l'app. */
export function openAppDb(load: (url: string) => Promise<SqlHandle> = (url) => Database.load(url)): Promise<Db> {
  opening ??= load(DB_URL).then(async (handle) => {
    // Après un rechargement de la fenêtre, le greffon SQL ouvre la base sans revérifier : on le fait ici.
    // Sans la table du greffon (base de test), il n'y a rien à comparer.
    const [schema] = await handle.select<{ version: number | null }[]>("SELECT MAX(version) AS version FROM _sqlx_migrations", [])
      .catch(() => []);
    if ((schema?.version ?? 0) > SCHEMA_VERSION) throw new NewerDatabaseError();
    await handle.execute("PRAGMA foreign_keys = ON", []);
    return wrapDb(handle);
  }).catch((e: unknown) => {
    throw NEWER.test(String(e)) ? new NewerDatabaseError() : e;
  });
  return opening;
}
