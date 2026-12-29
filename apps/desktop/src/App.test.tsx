import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { cleanup } from "@testing-library/react";
import type { UserProfile } from "@bbl/contracts";
import { App } from "./App";
import { loadOnboarding } from "./onboarding/onboarding-state";
import { Diode } from "./ui/Diode";

beforeEach(() => localStorage.setItem("bbl.onboarding.v1", JSON.stringify({ done: true, demoMode: true, profile: null })));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("affiche la coque avec les écrans qui existent en français, Accueil par défaut", () => {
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
  const chosen: string[] = [];
  const practices = { skills: async () => [], load: async () => null, request: async () => {}, createFolder: async () => false, openFolder: async () => {}, verify: async () => [], requestReview: async () => {}, subscribe: () => () => {} };
  const lessons = { skills: async () => [], load: async () => null, request: async () => {}, update: async () => {}, extend: async () => {}, dismiss: async () => {}, subscribe: () => () => {} };
  const classer = async () => ({
    trust: { list: async () => ({ trusted: [], removedPeople: [] }), add: async () => null, remove: async () => 0, person: async () => 0 },
    lessons, practices, quizzes: { load: async () => null, request: async () => {}, start: async () => {}, submit: async () => {}, diagnose: async () => {}, draft: () => ({}), keep: () => {}, reasons: () => ({}), contest: async () => {}, subscribe: () => () => {} },
    videos: { load: async () => null, request: async () => {}, subscribe: () => () => {} },
    list: async () => [{ id: "1", title: "Le cache de prompt", status: "classified", summary: "Résumé.", score: 0.8, why: "Tu veux réduire tes coûts.", importedAt: "2026-12-23T10:00:00Z" }],
    retry: async () => {}, readMore: async () => {}, remove: async () => {}, refresh: async () => ({ message: "", accepted: true }), unattached: async () => 0, attach: async () => {},
    submit: async () => ({ message: "Texte trop court.", accepted: false }), submitPdf: async () => ({ message: "", accepted: true }), submitImage: async () => ({ message: "", accepted: true }), watch: async () => ({ items: [], errors: [] }), notice: () => null, subscribe: () => () => {},
    conflicts: async () => [{
      old: { id: "o", text: "Le contexte est de 200 000 tokens", quote: "q", status: "contested" as const, product: null, title: "A", domain: "a.dev", publishedAt: null },
      fresh: { id: "n", text: "Le contexte est d’un million de tokens", quote: "q", status: "contested" as const, product: null, title: "B", domain: "b.dev", publishedAt: null },
    }],
    arbitrate: async (_c: unknown, choice: string) => {
      chosen.push(choice);
      return async () => void chosen.push("annulé");
    },
    verification: () => undefined,
    verify: async () => ({ status: "no_official" as const }),
    applyVerification: async () => async () => {},
  });
  render(<App classer={classer} />);
  fireEvent.click(screen.getByRole("button", { name: "Boîte de réception" }));
  expect(await screen.findByText("Le cache de prompt")).toBeTruthy();
  expect(screen.getByText("Pourquoi ça te concerne : Tu veux réduire tes coûts.")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Adopter la nouvelle" }));
  fireEvent.click(await screen.findByRole("button", { name: "Annuler le dernier arbitrage" }));
  await screen.findByText("À arbitrer (1)");
  expect(chosen).toEqual(["adopt_new", "annulé"]);
  // Une saisie refusée reste dans le champ.
  const field = screen.getByLabelText("Importer un lien ou un texte") as HTMLTextAreaElement;
  fireEvent.change(field, { target: { value: "mon texte" } });
  fireEvent.click(screen.getByRole("button", { name: "Importer" }));
  expect(await screen.findByText("Texte trop court.")).toBeTruthy();
  expect(field.value).toBe("mon texte");
});

test("le profil se modifie dans les Réglages, et l'app s'en souvient", async () => {
  const saved: UserProfile[] = [];
  const profile: UserProfile = { typologies: ["evals"], level: "beginner", tools: [], goal: null, language: "fr" };
  localStorage.setItem("bbl.onboarding.v1", JSON.stringify({ done: true, demoMode: false, profile }));
  render(<App saveProfile={async (p) => void saved.push(p)} />);
  fireEvent.click(screen.getByRole("button", { name: "Réglages" }));
  expect((screen.getByLabelText("Évaluation et qualité") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText("Avancé"));
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(await screen.findByText("Profil enregistré.")).toBeTruthy();
  expect(saved).toEqual([{ ...profile, level: "advanced" }]);
  expect(loadOnboarding()).toMatchObject({ done: true, profile: { level: "advanced" } });
});
