import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BackupNotice, BackupSettings, type BackupBackend } from "./BackupSettings";

afterEach(cleanup);

const fake = (over: Partial<BackupBackend> = {}): BackupBackend => ({
  state: async () => ({ dossier: "C:\\BBL\\sauvegardes", message: null }),
  save: async () => "D:\\copie.db",
  pick: async () => ({ fichier: "D:\\copie.db", sauvegarde: { contenus: 3, competences: 2, cours: 1 }, actuelle: { contenus: 9, competences: 4, cours: 5 } }),
  restore: vi.fn(async () => {}),
  ...over,
});

test("restaurer montre ce qui sera remplacé et ne fait rien sans confirmation", async () => {
  const backend = fake();
  render(<BackupSettings backend={backend} />);
  fireEvent.click(screen.getByRole("button", { name: "Restaurer…" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("3 contenu(s) importé(s)");
  expect(dialog.textContent).toContain("9 contenu(s) importé(s)");
  fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
  expect(backend.restore).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Restaurer…" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remplacer et redémarrer" }));
  expect(backend.restore).toHaveBeenCalledTimes(1);
});

test("un fichier refusé affiche la raison, sans confirmation possible", async () => {
  render(<BackupSettings backend={fake({ pick: () => Promise.reject("Fichier illisible.") })} />);
  fireEvent.click(screen.getByRole("button", { name: "Restaurer…" }));
  expect(await screen.findByText("Fichier illisible.")).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("sauvegarder dit où, et le bandeau montre le résultat du lancement", async () => {
  render(<BackupSettings backend={fake()} />);
  fireEvent.click(screen.getByRole("button", { name: "Sauvegarder" }));
  expect(await screen.findByText("Sauvegarde enregistrée : D:\\copie.db")).toBeTruthy();
  render(<BackupNotice backend={fake({ state: async () => ({ dossier: "", message: "Sauvegarde restaurée." }) })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Fermer" }));
  expect(screen.queryByText("Sauvegarde restaurée.")).toBeNull();
});
