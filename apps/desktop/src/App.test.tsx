import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { cleanup } from "@testing-library/react";
import { App } from "./App";
import { Diode } from "./ui/Diode";

afterEach(cleanup);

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
