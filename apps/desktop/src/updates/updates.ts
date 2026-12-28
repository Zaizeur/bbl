import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { check } from "@tauri-apps/plugin-updater";
import { useCallback, useEffect, useRef, useState } from "react";
import { settingsStore } from "../db/settings-store";
import { claudeBusy } from "../llm/claude-code-provider";

const AUTO_KEY = "bbl.updates.auto";

export const loadAutoCheck = () => settingsStore.getItem(AUTO_KEY) !== "off";
export const saveAutoCheck = (on: boolean) => settingsStore.setItem(AUTO_KEY, on ? "on" : "off");

export interface AvailableUpdate {
  version: string;
  /** Télécharge puis lance l'installeur ; sous Windows l'app se ferme et se rouvre. `percent` : null si la taille est inconnue. */
  install: (onProgress: (percent: number | null) => void) => Promise<void>;
}

export interface UpdateBackend {
  version: () => Promise<string>;
  /** Faux pour un build sans clé ni adresse de mise à jour (essai, développement). */
  configured: () => Promise<boolean>;
  check: () => Promise<AvailableUpdate | null>;
}

export const tauriUpdates: UpdateBackend = {
  version: async () => getVersion(),
  configured: async () => invoke<boolean>("updates_configured"),
  check: async () => {
    const update = await check({ timeout: 30_000 });
    if (!update) return null;
    return {
      version: update.version,
      install: async (onProgress) => {
        let total = 0;
        let done = 0;
        await update.downloadAndInstall((e) => {
          if (e.event === "Started") total = e.data.contentLength ?? 0;
          if (e.event === "Progress") done += e.data.chunkLength;
          onProgress(total ? Math.min(100, Math.round((done / total) * 100)) : null);
        });
      },
    };
  },
};

export type UpdateStatus =
  | { kind: "idle" | "checking" | "upToDate" }
  | { kind: "available"; version: string }
  | { kind: "installing"; percent: number | null }
  /** `retry` : version dont l'installation a échoué (une simple vérification ratée n'en a pas). */
  | { kind: "error"; message: string; retry?: string };

export function useUpdates(backend: UpdateBackend) {
  const [configured, setConfigured] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [status, setStatus] = useState<UpdateStatus>({ kind: "idle" });
  const [auto, setAutoState] = useState(loadAutoCheck);
  const found = useRef<AvailableUpdate | null>(null);

  /** `silent` : au démarrage, être hors ligne ne doit rien afficher. */
  const checkNow = useCallback(async (silent = false) => {
    setStatus({ kind: "checking" });
    try {
      found.current = await backend.check();
      setStatus(found.current ? { kind: "available", version: found.current.version } : { kind: "upToDate" });
    } catch (e) {
      setStatus(silent ? { kind: "idle" } : { kind: "error", message: `Vérification impossible : ${String(e)}` });
    }
  }, [backend]);

  useEffect(() => {
    // Hors de Tauri (tests, navigateur), ces appels échouent : la fonction reste inactive.
    backend.version().then(setVersion, () => {});
    backend.configured().then((ok) => {
      setConfigured(ok);
      if (ok && loadAutoCheck()) void checkNow(true);
    }, () => {});
  }, [backend, checkNow]);

  const install = useCallback(async () => {
    const update = found.current;
    if (!update) return;
    // L'installation ferme l'app sans prévenir : le travail en cours serait perdu.
    if (claudeBusy()) {
      setStatus({ kind: "error", message: "Claude travaille encore : installe la mise à jour quand il aura fini.", retry: update.version });
      return;
    }
    setStatus({ kind: "installing", percent: null });
    try {
      await update.install((percent) => setStatus({ kind: "installing", percent }));
    } catch (e) {
      setStatus({ kind: "error", message: `Mise à jour impossible : ${String(e)}`, retry: update.version });
    }
  }, []);

  const setAuto = useCallback((on: boolean) => {
    saveAutoCheck(on);
    setAutoState(on);
  }, []);

  return { configured, version, status, auto, setAuto, checkNow, install };
}

export type Updates = ReturnType<typeof useUpdates>;
