import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "./App";

test("affiche le nom de l’app en français", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "BBL" })).toBeTruthy();
  expect(screen.getByText(/Bip Boup and Learn/)).toBeTruthy();
});
