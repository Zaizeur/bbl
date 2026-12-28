import type { Db } from "../queue/task-queue";

/** Réglages autrefois gardés seulement dans le localStorage de la webview. */
export const SETTING_KEYS = ["bbl.onboarding.v1", "bbl.agent-settings.v1", "bbl.veille.v1", "bbl.veille.ecartes.v1", "bbl.updates.auto"];

let base: Db | null = null;
let cache = new Map<string, string>();
/** Les écritures sont mises bout à bout : la dernière valeur saisie reste la dernière enregistrée. */
let writes: Promise<void> = Promise.resolve();

const SAVE = "INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";

/** Marque une valeur pas encore confirmée par la base (écriture ratée, app fermée trop tôt). */
const unsaved = (key: string) => `${key}.unsaved`;

async function save(db: Db, key: string, value: string) {
  await db.run(SAVE, [key, value]);
  // Une saisie plus récente garde sa marque jusqu'à sa propre écriture.
  if (localStorage.getItem(key) === value) localStorage.removeItem(unsaved(key));
}

const warn = (e: unknown) => console.warn("Réglage non enregistré dans la base :", e);

/**
 * À appeler avant le premier rendu : charge les réglages de la base et y reprend
 * ceux d'avant leur arrivée en base, ou dont l'écriture n'a pas abouti.
 * Sans base (navigateur, base illisible), le localStorage continue de servir.
 */
export async function hydrateSettings(open: () => Promise<Db>): Promise<void> {
  base = null;
  try {
    const db = await open();
    const rows = await db.all<{ key: string; value: string }>("SELECT key, value FROM app_setting", []);
    const loaded = new Map(rows.map((r) => [r.key, r.value]));
    // Base sans aucun réglage : elle date d'avant leur arrivée en base, tout est à reprendre (même en plusieurs lancements).
    // Sinon, un réglage absent l'est pour de bon : le reprendre déferait la restauration d'une sauvegarde.
    if (!SETTING_KEYS.some((key) => loaded.has(key))) {
      for (const key of SETTING_KEYS) if (localStorage.getItem(key) !== null) localStorage.setItem(unsaved(key), "1");
    }
    for (const key of SETTING_KEYS) {
      const old = localStorage.getItem(key);
      if (old === null || !localStorage.getItem(unsaved(key))) continue;
      await save(db, key, old);
      loaded.set(key, old);
    }
    cache = loaded;
    base = db;
  } catch (e) {
    warn(e);
  }
}

/**
 * Lecture immédiate comme le localStorage. La base fait foi ; le localStorage reste une copie,
 * pour qu'une ancienne version de l'app ou une base illisible retrouve les réglages.
 */
export const settingsStore: Pick<Storage, "getItem" | "setItem"> = {
  getItem: (key) => (base ? (cache.get(key) ?? null) : localStorage.getItem(key)),
  setItem: (key, value) => {
    localStorage.setItem(key, value);
    const db = base;
    // Marqué même sans base : la prochaine lecture de la base reprendra cette saisie.
    localStorage.setItem(unsaved(key), "1");
    if (!db) return;
    cache.set(key, value);
    writes = writes.then(() => save(db, key, value)).catch(warn);
  },
};

/** Attend les écritures en cours (tests). */
export const settingsSaved = () => writes;
