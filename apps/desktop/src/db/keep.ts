import type { Db } from "../queue/task-queue";

/**
 * Ce qui a été payé à Claude ou saisi par la personne, et qui ne doit pas disparaître avec l'app
 * (table app_setting, clés « keep.… »). Une panne d'écriture est signalée sans bloquer l'écran.
 */
export interface Keep {
  read<T>(key: string): Promise<T | null>;
  write(key: string, value: unknown): void;
  remove(key: string): void;
}

export function createKeep(db: Db): Keep {
  /** Les écritures sont mises bout à bout : la dernière saisie reste la dernière enregistrée. */
  let writes: Promise<unknown> = Promise.resolve();
  const chain = (sql: string, params: string[]) =>
    void (writes = writes.then(() => db.run(sql, params)).catch((e: unknown) => console.warn("Saisie non gardée :", e)));
  return {
    read: async <T>(key: string) => {
      await writes;
      try {
        const [row] = await db.all<{ value: string }>("SELECT value FROM app_setting WHERE key = ?", [`keep.${key}`]);
        return row ? (JSON.parse(row.value) as T) : null;
      } catch {
        return null;
      }
    },
    write: (key, value) => chain("INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [`keep.${key}`, JSON.stringify(value)]),
    remove: (key) => chain("DELETE FROM app_setting WHERE key = ?", [`keep.${key}`]),
  };
}
