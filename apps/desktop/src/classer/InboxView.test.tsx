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

test("vérifier sur le web : rien ne change avant « Appliquer ce verdict »", async () => {
  const side = (id: string) => ({ id, text: `Affirmation ${id}`, quote: "q", status: "contested" as const, product: "Claude", title: id, domain: null, publishedAt: null });
  const conflict = { old: side("o"), fresh: side("n") };
  const verdict = { status: "verified" as const, verdict: "new" as const, url: "https://claude.com/pricing", quote: "Included in the Pro plan.", publisher: "Anthropic", explanation: "La page le dit." };
  const web = { verify: vi.fn(async () => verdict), verification: () => undefined, applyVerification: vi.fn(async () => async () => {}) };
  render(<InboxView load={async () => []} submit={vi.fn()} conflicts={async () => [conflict]} arbitrate={vi.fn()} web={web} />);
  fireEvent.click(await screen.findByRole("button", { name: "Vérifier sur le web" }));
  expect(await screen.findByText("Source officielle Anthropic : la nouvelle est juste.")).toBeTruthy();
  expect(web.applyVerification).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Appliquer ce verdict" }));
  await vi.waitFor(() => expect(web.applyVerification).toHaveBeenCalledWith(conflict, verdict));
  expect(await screen.findByRole("button", { name: "Annuler le dernier arbitrage" })).toBeTruthy();
});

test("contenu long : ce qui n'a pas été lu est dit, et la suite se lance d'ici", async () => {
  const readMore = vi.fn(async () => {});
  const reading = { done: 10, planned: 10, percent: 86, left: 2, from: "Chapitre 12", busy: false };
  const base = { status: "classified", summary: null, score: null, why: null, importedAt: "2026-12-29T00:00:00Z" };
  render(<InboxView submit={vi.fn()} readMore={readMore} load={async () => [
    { ...base, id: "a", title: "Livre", reading },
    { ...base, id: "b", title: "Manuel", status: "pending", reading: { ...reading, done: 2, planned: 6, left: 4, from: null, busy: true } },
    { ...base, id: "c", title: "Guide", reading: { ...reading, percent: 100, left: 0, from: null } },
  ]} />);
  await screen.findByText("Lu à 86 %. Le reste n'a pas été analysé, à partir de : « Chapitre 12… ».");
  screen.getByText("Contenu long : 2 parties lues sur 6.");
  screen.getByText("Contenu long, lu en entier.");
  const buttons = screen.getAllByRole("button", { name: /^Lire la suite/ });
  expect(buttons.map((b) => b.textContent)).toEqual(["Lire la suite (2 analyses Claude)"]);
  fireEvent.click(buttons[0]!);
  await vi.waitFor(() => expect(readMore).toHaveBeenCalledWith("a"));
});
