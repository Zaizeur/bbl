import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { AgentSettingsView } from "./AgentSettingsView";
import { DEFAULT_SETTINGS, applyPreset, loadSettings, resolveRoute, setAgent } from "./agent-settings";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("Équilibré par défaut, avec les routes de la spec", () => {
  expect(resolveRoute(DEFAULT_SETTINGS, "author")).toEqual({ model: "sonnet", effort: "medium", enabled: true });
  expect(resolveRoute(applyPreset("economy"), "web_verifier").enabled).toBe(false);
});

test("un écart s’ajoute, et disparaît s’il revient au préréglage", () => {
  const s = setAgent(DEFAULT_SETTINGS, "grader", { model: "sonnet" });
  expect(s.overrides.grader).toEqual({ model: "sonnet" });
  expect(setAgent(s, "grader", { model: "haiku" }).overrides).toEqual({});
});

test("appliquer un préréglage efface les écarts", () => {
  const s = setAgent(DEFAULT_SETTINGS, "author", { model: "opus" });
  expect(applyPreset("max_quality").overrides).toEqual({});
  expect(resolveRoute(s, "author").model).toBe("opus");
});

test("une valeur stockée illisible revient au défaut", () => {
  expect(loadSettings({ getItem: () => "{oops" })).toEqual(DEFAULT_SETTINGS);
  expect(loadSettings({ getItem: () => '{"preset":"turbo"}' })).toEqual(DEFAULT_SETTINGS);
});

test("l’écran change un modèle, marque l’agent personnalisé et enregistre", () => {
  render(<AgentSettingsView />);
  fireEvent.change(screen.getByLabelText("Modèle de Auteur"), { target: { value: "opus" } });
  expect(screen.getByText("personnalisé")).toBeTruthy();
  expect(loadSettings().overrides.author).toEqual({ model: "opus" });
  fireEvent.click(screen.getByRole("radio", { name: "Économe" }));
  expect(screen.queryByText("personnalisé")).toBeNull();
  expect((screen.getByLabelText("Modèle de Extracteur") as HTMLSelectElement).value).toBe("haiku");
});

test("seuls les agents que l'app appelle sont réglables", () => {
  render(<AgentSettingsView />);
  expect(screen.getAllByRole("checkbox")).toHaveLength(8);
  // « Vérifier sur le web » renvoie ici quand il est désactivé.
  expect(screen.getByLabelText("Activer Vérificateur web")).toBeTruthy();
});
