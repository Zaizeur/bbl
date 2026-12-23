import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup } from "@testing-library/react";
import { App } from "./App";
import { Diode } from "./ui/Diode";

beforeEach(() => localStorage.setItem("bbl.onboarding.v1", JSON.stringify({ done: true, demoMode: true, profile: null })));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("affiche la coque avec les 7 écrans en français, Accueil par défaut", () => {
  render(<App />);
  const nav = screen.getByRole("navigation", { name: "Navigation principale" });
  expect(nav.querySelectorAll("button")).toHaveLength(7);
  expect(screen.getByRole("heading", { name: "Accueil" })).toBeTruthy();
});

test("navigue au clic et au clavier (Alt+2 → Arbre)", () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Réglages" }));
  expect(screen.getByRole("heading", { name: "Réglages" })).toBeTruthy();
  fireEvent.keyDown(window, { key: "2", altKey: true });
  expect(screen.getByRole("heading", { name: "Arbre" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Arbre" }).getAttribute("aria-current")).toBe("page");
});

test("la diode porte un libellé et un symbole, pas seulement une couleur", () => {
  render(<Diode color="yellow" />);
  const d = screen.getByRole("img", { name: "À réviser" });
  expect(d.textContent).toBe("◷");
});

test("premier lancement : l’onboarding s’affiche", () => {
  localStorage.clear();
  render(<App checkClaude={async () => ({ ready: true, detail: "ok" })} />);
  expect(screen.getByRole("heading", { name: "Bienvenue" })).toBeTruthy();
});

test("la boîte de réception affiche les imports de la chaîne", async () => {
  const classer = async () => ({
    list: async () => [{ id: "1", title: "Le cache de prompt", status: "classified", summary: "Résumé.", score: 0.8, why: "Tu veux réduire tes coûts.", importedAt: "2026-12-23T10:00:00Z" }],
    submit: async () => ({ message: "Texte trop court.", accepted: false }), submitPdf: async () => ({ message: "", accepted: true }), notice: () => null, subscribe: () => () => {},
  });
  render(<App classer={classer} />);
  fireEvent.click(screen.getByRole("button", { name: "Boîte de réception" }));
  expect(await screen.findByText("Le cache de prompt")).toBeTruthy();
  expect(screen.getByText("Pourquoi ça te concerne : Tu veux réduire tes coûts.")).toBeTruthy();
  // Une saisie refusée reste dans le champ.
  const field = screen.getByLabelText("Importer un lien ou un texte") as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "mon texte" } });
  fireEvent.click(screen.getByRole("button", { name: "Importer" }));
  expect(await screen.findByText("Texte trop court.")).toBeTruthy();
  expect(field.value).toBe("mon texte");
});
