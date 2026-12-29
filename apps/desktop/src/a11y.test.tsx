/// <reference types="node" />
import { seedDemo } from "@bbl/demo";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { COURSE } from "./quiz/quiz-fixtures";
import { SCREENS } from "./shell/screens";

/**
 * Chaque écran de l'app réelle, sur une vraie base remplie, passé à axe-core.
 * jsdom ne calcule pas les styles : le contraste est vérifié à part, dans un navigateur (docs/pr-accessibilite.md).
 */
const sqlite = vi.hoisted(() => ({ current: null as null | import("node:sqlite").DatabaseSync }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => Promise.reject(new Error("hors de Tauri")) }));
vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    load: async () => ({
      select: async (q: string, p: (string | number | null)[]) => sqlite.current!.prepare(q).all(...p),
      execute: async (q: string, p: (string | number | null)[]) => void sqlite.current!.prepare(q).run(...p),
    }),
  },
}));

function database() {
  const db = new DatabaseSync(":memory:");
  const dir = "../../packages/contracts/migrations";
  for (const file of readdirSync(dir).sort()) db.exec(readFileSync(`${dir}/${file}`, "utf8"));
  seedDemo({ run: (q, p) => void db.prepare(q).run(...p) });
  db.prepare("INSERT INTO lesson (id, skill_id, version, course, claim_ids, prompt_version, model) VALUES ('l','skill-cache-de-prompt',1,?,'[\"claim-cache-de-prompt-0\"]','p','m')")
    .run(JSON.stringify(COURSE));
  return db;
}
sqlite.current = database();

const onboarded = () => localStorage.setItem("bbl.onboarding.v1", JSON.stringify({ done: true, demoMode: false, profile: null }));

async function violations() {
  const { violations } = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false } },
  });
  return violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.html).join(" | ")}`);
}

/** Laisse les lectures de la base s'afficher. */
const settled = () => waitFor(() => expect(document.body.textContent).not.toMatch(/Chargement…|Ouverture de la base/));

afterEach(() => {
  cleanup();
  localStorage.clear();
});
afterAll(() => sqlite.current!.close());

test.each(SCREENS.map((s) => s.label))("écran %s sans défaut d’accessibilité", async (label) => {
  onboarded();
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: label }));
  await settled();
  expect(await violations()).toEqual([]);
});

test("leçon et atelier d’une compétence choisie", async () => {
  onboarded();
  render(<App />);
  for (const label of ["Leçon", "Atelier"]) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    await settled();
    const select = await screen.findByRole("combobox", { name: /Compétence/ });
    fireEvent.change(select, { target: { value: "skill-cache-de-prompt" } });
    await settled();
    expect(await violations()).toEqual([]);
  }
});

test("compétence choisie dans l’arbre et fenêtre de capture", async () => {
  onboarded();
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Arbre" }));
  fireEvent.click((await screen.findAllByRole("button", { name: /Cache de prompt/ }))[0]!);
  expect(await violations()).toEqual([]);
  fireEvent.keyDown(window, { key: "i", ctrlKey: true });
  expect(await violations()).toEqual([]);
});

test("la fenêtre de capture garde le focus, puis le rend", async () => {
  onboarded();
  render(<App />);
  const settings = screen.getByRole("button", { name: "Réglages" });
  settings.focus();
  fireEvent.keyDown(window, { key: "i", ctrlKey: true });
  const field = screen.getByRole("textbox", { name: /Lien ou texte/ });
  expect(document.activeElement).toBe(field);
  const cancel = screen.getByRole("button", { name: "Annuler" });
  cancel.focus();
  fireEvent.keyDown(cancel, { key: "Tab" });
  expect(document.activeElement).toBe(field);
  fireEvent.keyDown(field, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(cancel);
  cancel.blur();
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(document.activeElement).toBe(field);
  fireEvent.keyDown(field, { key: "Escape" });
  expect(document.activeElement).toBe(settings);
});

test("chaque étape du premier lancement", async () => {
  render(<App checkClaude={async () => ({ ready: false, detail: "Claude Code introuvable." })} />);
  expect(await violations()).toEqual([]);
  for (const button of ["Commencer", "Essayer en mode démo", "Continuer"]) {
    fireEvent.click(await screen.findByRole("button", { name: button }));
    expect(await violations()).toEqual([]);
  }
});

test("fenêtre de recherche", async () => {
  onboarded();
  render(<App />);
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  await settled();
  expect(await violations()).toEqual([]);
});
