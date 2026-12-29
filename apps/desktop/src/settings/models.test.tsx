import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { AgentSettingsView } from "./AgentSettingsView";
import { EXPECTED_MODELS, modelName, modelNote } from "./models";

afterEach(cleanup);

test("les versions affichées sont celles que Rust demande", () => {
  const rust = readFileSync(join(__dirname, "../../src-tauri/src/claude.rs"), "utf8");
  for (const [alias, id] of Object.entries(EXPECTED_MODELS)) expect(rust).toContain(`("${alias}", "${id}")`);
});

test("nom lisible, et version attendue seulement dans la même famille", () => {
  expect(modelName("claude-haiku-5-5-20251001")).toBe("Haiku 5.5");
  expect(modelName("un-autre")).toBe("un-autre");
  expect(modelNote("claude-sonnet-5-5", "sonnet")).toEqual({ name: "Sonnet 5.5", expected: "Sonnet 5.6" });
  expect(modelNote("claude-sonnet-5-6", "sonnet").expected).toBeNull();
  expect(modelNote("claude-opus-5-6", "sonnet").expected).toBeNull();
});

test("les réglages montrent le modèle qui a répondu à chaque agent", async () => {
  render(<AgentSettingsView lastModels={async () => ({ author: "claude-sonnet-5-5" })} />);
  expect(await screen.findByText(/A répondu : Sonnet 5\.5/)).toBeTruthy();
  expect(screen.getByText(/Attendu : Sonnet 5\.6/)).toBeTruthy();
  expect(screen.getAllByText(/A répondu/)).toHaveLength(1);
});
