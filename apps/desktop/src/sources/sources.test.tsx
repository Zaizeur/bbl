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

test("chaque personne a sa fiche, avec sa justification et la page qui la prouve", () => {
  render(<SourcesView />);
  expect(screen.getByText("Créateur de Claude Code.")).toBeTruthy();
  expect(screen.getByText("https://simonwillison.net/about")).toBeTruthy();
});

test("ajouter une source fiable et retirer une personne dit ce qui a été reclassé", async () => {
  const calls: unknown[][] = [];
  const trust = {
    list: async () => ({ trusted: [{ key: "exemple.dev", name: "Ada" }], removedPeople: ["simon-willison"] }),
    add: async (...a: unknown[]) => (calls.push(["add", ...a]), 2),
    remove: async (key: string) => (calls.push(["remove", key]), 0),
    person: async (...a: unknown[]) => (calls.push(["person", ...a]), 1),
  };
  render(<SourcesView trust={trust} />);
  expect(await screen.findByText("Ada : exemple.dev")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Adresse du site ou du compte"), { target: { value: "github.com/ada" } });
  fireEvent.click(screen.getByRole("button", { name: "Juger fiable" }));
  expect(await screen.findByText("Choix enregistré : 2 contenus reclassés.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remettre Simon Willison", hidden: true }));
  expect(await screen.findByText("Choix enregistré : 1 contenu reclassé.")).toBeTruthy();
  expect(calls).toEqual([["add", "github.com/ada", ""], ["person", "simon-willison", true]]);
});
