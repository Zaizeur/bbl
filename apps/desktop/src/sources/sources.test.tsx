import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { SourcesView } from "./SourcesView";

afterEach(cleanup);

test("un clic importe la page choisie, et elle seule, puis affiche la réponse", async () => {
  const asked: string[] = [];
  render(<SourcesView submit={async (url) => (asked.push(url), { message: "Importé.", accepted: true })} />);
  expect(asked).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Importer : Anthropic, Claude Code : vue d'ensemble" }));
  expect(await screen.findByText("Importé.")).toBeTruthy();
  expect(asked).toEqual(["https://code.claude.com/docs/en/overview"]);
});

test("sans base locale, rien ne s'importe", () => {
  render(<SourcesView />);
  expect(screen.getAllByRole("button").every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
});
