import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Onboarding } from "./Onboarding";
import { INITIAL_ONBOARDING, loadOnboarding } from "./onboarding-state";

afterEach(cleanup);

test("parcours complet avec Claude Code connecté", async () => {
  const onDone = vi.fn();
  render(<Onboarding checkClaude={async () => ({ ready: true, detail: "Claude Code 2.1 connecté." })} onDone={onDone} />);
  fireEvent.click(screen.getByRole("button", { name: "Commencer" }));
  expect(await screen.findByText("Claude Code 2.1 connecté.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
  const submit = screen.getByRole("button", { name: "Continuer" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Agents et outils"));
  fireEvent.click(screen.getByLabelText("Avancé"));
  fireEvent.click(submit);
  fireEvent.click(screen.getByRole("button", { name: "Ouvrir BBL" }));
  expect(onDone).toHaveBeenCalledWith({
    done: true,
    demoMode: false,
    profile: { typologies: ["agents_tools"], level: "advanced", tools: [], goal: null, language: "fr" },
  });
});

test("sans Claude Code : procédure d’installation, nouvelle vérification ou mode démo", async () => {
  const check = vi.fn(async () => ({ ready: false, detail: "Claude Code n’est pas installé." }));
  const onDone = vi.fn();
  render(<Onboarding checkClaude={check} onDone={onDone} />);
  fireEvent.click(screen.getByRole("button", { name: "Commencer" }));
  expect(await screen.findByText("Claude Code n’est pas installé.")).toBeTruthy();
  expect(screen.getByText(/connecte-toi avec ton compte Claude Pro/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Vérifier à nouveau" }));
  await screen.findByText("Claude Code n’est pas installé.");
  expect(check).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Essayer en mode démo" }));
  fireEvent.click(screen.getByLabelText("Sécurité"));
  fireEvent.click(screen.getByRole("button", { name: "Continuer" }));
  fireEvent.click(screen.getByRole("button", { name: "Ouvrir BBL" }));
  expect(onDone.mock.calls[0]![0].demoMode).toBe(true);
});

test("un état stocké invalide relance l’onboarding", () => {
  expect(loadOnboarding({ getItem: () => '{"done":"oui"}' })).toEqual(INITIAL_ONBOARDING);
});
