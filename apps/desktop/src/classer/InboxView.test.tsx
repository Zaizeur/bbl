import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { InboxView } from "./InboxView";

afterEach(cleanup);

test("un post X propose de coller le fil, envoyé sous son lien", async () => {
  const submit = vi.fn(async () => ({ message: "ok", accepted: true }));
  const row = { id: "i1", title: "Ada : post", status: "classified", summary: null, score: null, why: null,
    importedAt: "2026-12-24T07:00:00Z", threadUrl: "https://x.com/ada/status/123" };
  render(<InboxView load={async () => [row]} submit={submit} />);
  fireEvent.click(await screen.findByRole("button", { name: "Coller le fil complet : Ada : post" }));
  fireEvent.change(screen.getByLabelText(/colle ici tout le fil/), { target: { value: "  tout le fil  " } });
  fireEvent.click(screen.getByRole("button", { name: "Remplacer le post" }));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledWith("https://x.com/ada/status/123\ntout le fil"));
});

test("Ctrl+V d'une capture l'envoie ; un texte collé est laissé au champ", async () => {
  const submitImage = vi.fn(async () => ({ message: "Image ajoutée", accepted: true }));
  render(<InboxView load={async () => []} submit={vi.fn()} submitImage={submitImage} />);
  const file = new File(["x"], "capture.png", { type: "image/png" });
  const paste = (text: string) => fireEvent.paste(screen.getByLabelText("Importer un lien ou un texte"), { clipboardData: { files: [file], getData: () => text } });
  paste("du texte");
  expect(submitImage).not.toHaveBeenCalled();
  paste("");
  await vi.waitFor(() => expect(submitImage).toHaveBeenCalledWith("capture.png", file));
  expect((await screen.findByRole("status")).textContent).toBe("Image ajoutée");
});

test("supprimer demande une confirmation, et affiche le refus", async () => {
  const remove = vi.fn(async () => { throw new Error("Claude analyse ce contenu."); });
  const row = { id: "i1", title: "Un article", status: "classified", summary: null, score: null, why: null, importedAt: "2026-12-24T07:00:00Z" };
  render(<InboxView load={async () => [row]} submit={vi.fn()} remove={remove} />);
  fireEvent.click(await screen.findByRole("button", { name: "Supprimer : Un article" }));
  expect(remove).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmer" }));
  await screen.findByText("Claude analyse ce contenu.");
  expect(remove).toHaveBeenCalledWith("i1");
});
