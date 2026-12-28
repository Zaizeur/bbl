/// <reference types="node" />
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { loadOnboarding } from "../onboarding/onboarding-state";
import type { Db } from "../queue/task-queue";
import { loadSettings, saveSettings } from "../settings/agent-settings";
import { hydrateSettings, settingsSaved, settingsStore } from "./settings-store";

function database(): Db {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("../../packages/contracts/migrations/004_app_setting.sql", "utf8"));
  return {
    all: async <T>(sql: string, params: (string | number | null)[]) => sqlite.prepare(sql).all(...params) as T[],
    run: async (sql, params) => void sqlite.prepare(sql).run(...params),
  };
}

const noDatabase = () => Promise.reject(new Error("hors de Tauri"));

afterEach(async () => {
  await hydrateSettings(noDatabase);
  localStorage.clear();
});

test("les réglages déjà enregistrés passent dans la base et survivent à la perte du localStorage", async () => {
  const profile = { typologies: [], level: "advanced", tools: [], goal: null, language: "fr" };
  localStorage.setItem("bbl.onboarding.v1", JSON.stringify({ done: true, demoMode: false, profile }));
  localStorage.setItem("bbl.agent-settings.v1", JSON.stringify({ preset: "economy", overrides: {} }));
  const db = database();
  await hydrateSettings(async () => db);
  localStorage.clear();
  await hydrateSettings(async () => db);
  expect(loadOnboarding()).toMatchObject({ done: true, profile: { level: "advanced" } });
  expect(loadSettings().preset).toBe("economy");
});

test("la base fait foi sur une copie plus ancienne, et garde la dernière saisie", async () => {
  const db = database();
  await hydrateSettings(async () => db);
  saveSettings({ preset: "economy", overrides: {} });
  saveSettings({ preset: "max_quality", overrides: {} });
  await settingsSaved();
  localStorage.setItem("bbl.agent-settings.v1", JSON.stringify({ preset: "balanced", overrides: {} }));
  await hydrateSettings(async () => db);
  expect(loadSettings().preset).toBe("max_quality");
});

test("une saisie que la base a refusée est reprise au lancement suivant", async () => {
  const db = database();
  await hydrateSettings(async () => db);
  saveSettings({ preset: "economy", overrides: {} });
  await settingsSaved();
  await hydrateSettings(async () => ({ ...db, run: () => Promise.reject(new Error("base verrouillée")) }));
  saveSettings({ preset: "max_quality", overrides: {} });
  await settingsSaved();
  await hydrateSettings(async () => db);
  expect(loadSettings().preset).toBe("max_quality");
});

test("sauvegarde restaurée : un réglage qu'elle n'avait pas ne revient pas du localStorage", async () => {
  const db = database();
  await hydrateSettings(async () => db);
  settingsStore.setItem("bbl.updates.auto", "on");
  saveSettings({ preset: "max_quality", overrides: {} });
  await settingsSaved();
  // La sauvegarde date d'avant le choix du préréglage.
  await db.run("DELETE FROM app_setting WHERE key = 'bbl.agent-settings.v1'", []);
  await hydrateSettings(async () => db);
  expect(loadSettings().preset).toBe("balanced");
});

test("reprise des anciens réglages coupée au milieu : le lancement suivant la termine", async () => {
  const db = database();
  localStorage.setItem("bbl.agent-settings.v1", JSON.stringify({ preset: "economy", overrides: {} }));
  localStorage.setItem("bbl.updates.auto", "off");
  let left = 1;
  await hydrateSettings(async () => ({ ...db, run: (sql, params) => (left-- > 0 ? db.run(sql, params) : Promise.reject(new Error("coupée"))) }));
  await hydrateSettings(async () => db);
  expect(loadSettings().preset).toBe("economy");
  expect(settingsStore.getItem("bbl.updates.auto")).toBe("off");
});

test("sans base, le localStorage continue de servir", async () => {
  await hydrateSettings(noDatabase);
  settingsStore.setItem("bbl.updates.auto", "off");
  expect(settingsStore.getItem("bbl.updates.auto")).toBe("off");
  expect(localStorage.getItem("bbl.updates.auto")).toBe("off");
});
