import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { WatchSource } from "@bbl/import";
import { WatchPanel } from "./WatchPanel";

afterEach(() => (cleanup(), localStorage.clear()));

const item = (n: number) => ({ url: `https://exemple.fr/${n}`, title: `Article ${n}`, publishedAt: "2026-12-23T00:00:00.000Z", source: "Blog" });

test("rien sans le bouton ; seules les cases cochées sont importées", async () => {
  const launched: number[] = [];
  const imported: string[] = [];
  render(<WatchPanel watch={async (s) => (launched.push(s.length), { items: [item(1), item(2)], errors: [] })}
    submit={async (url) => (imported.push(url), { message: "Importé.", accepted: true })} />);
  expect(launched).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Lancer la veille" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: /Article 2/ }));
  expect(screen.getByText(/Au moins 1 appel à Claude/)).toBeTruthy();
  expect(imported).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Importer la sélection (1)" }));
  expect(await screen.findByText("Importé.")).toBeTruthy();
  expect(imported).toEqual(["https://exemple.fr/2"]);
});

test("le choix des sources et les flux ajoutés sont gardés", async () => {
  const asked: string[][] = [];
  const watch = async (s: readonly WatchSource[]) => (asked.push(s.map((x) => x.url)), { items: [], errors: [] });
  const submit = async () => ({ message: "", accepted: true });
  render(<WatchPanel watch={watch} submit={submit} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Simon Willison" }));
  fireEvent.change(screen.getByLabelText("Adresse d'un flux ou d'un dépôt GitHub"), { target: { value: "https://exemple.fr/flux.xml" } });
  fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
  cleanup();
  render(<WatchPanel watch={watch} submit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: "Lancer la veille" }));
  await screen.findByText("Aucune nouveauté à importer.");
  expect(asked[0]).toContain("https://exemple.fr/flux.xml");
  expect(asked[0]).not.toContain("https://simonwillison.net/atom/everything/");
});

test("un dépôt suivi sous un nom : ses versions sont demandées, puis il se retire", async () => {
  const asked: WatchSource[][] = [];
  const watch = async (s: readonly WatchSource[]) => (asked.push([...s]), { items: [], errors: [] });
  render(<WatchPanel watch={watch} submit={async () => ({ message: "", accepted: true })} />);
  fireEvent.change(screen.getByLabelText("Nom de la personne ou du projet"), { target: { value: "Ma sélection" } });
  fireEvent.change(screen.getByLabelText("Adresse d'un flux ou d'un dépôt GitHub"), { target: { value: "https://github.com/exemple/outil" } });
  fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
  fireEvent.click(screen.getByRole("button", { name: "Lancer la veille" }));
  await screen.findByText("Aucune nouveauté à importer.");
  expect(asked[0]!.at(-1)).toMatchObject({ label: "Ma sélection", kind: "releases", url: "https://api.github.com/repos/exemple/outil/releases?per_page=20" });
  fireEvent.click(screen.getByRole("button", { name: "Retirer la source https://github.com/exemple/outil" }));
  expect(screen.queryByText(/Ma sélection/)).toBeNull();
});

test("la raison est dite ; une nouveauté écartée et ses reprises ne sont plus demandées, puis se remettent", async () => {
  const skipped: string[][] = [];
  const watch = async (_: unknown, skip: ReadonlySet<string>) =>
    (skipped.push([...skip]), { items: skip.size ? [] : [{ ...item(1), reasons: ["Ton outil : Cursor"], also: [item(2)] }], errors: [] });
  const submit = async () => ({ message: "", accepted: true });
  render(<WatchPanel watch={watch} submit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: "Lancer la veille" }));
  expect(await screen.findByText("Ton outil : Cursor")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: /Article 2/ }));
  fireEvent.click(screen.getByRole("button", { name: "Écarter Article 1" }));
  expect(screen.queryByRole("checkbox", { name: /Article/ })).toBeNull();
  cleanup();
  render(<WatchPanel watch={watch} submit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: "Lancer la veille" }));
  await screen.findByText("Aucune nouveauté à importer.");
  expect(skipped[1]).toEqual(["https://exemple.fr/1", "https://exemple.fr/2"]);
  fireEvent.click(screen.getByRole("button", { name: "Remettre Article 1" }));
  expect(screen.getByText("Écartées (1)")).toBeTruthy();
});
