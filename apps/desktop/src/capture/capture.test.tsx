import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { InboxView } from "../classer/InboxView";
import { Capture } from "./Capture";
import { parseCaptureLink } from "./link";

afterEach(cleanup);

const ok = (message: string) => vi.fn(async () => ({ message, accepted: true }));
const image = new File(["x"], "capture.png", { type: "image/png" });
const data = (values: Record<string, string> = {}, files: File[] = []) => ({
  getData: (type: string) => values[type] ?? "",
  types: [...Object.keys(values), ...(files.length ? ["Files"] : [])],
  files,
});
const field = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const importButton = () => screen.getByRole("button", { name: "Importer" });

test("Ctrl+I ouvre la fenêtre ; « Importer » envoie, ferme et annonce le résultat", async () => {
  const submit = ok("Lien ajouté.");
  render(<Capture submit={submit} />);
  fireEvent.keyDown(window, { key: "i", ctrlKey: true });
  fireEvent.change(field(), { target: { value: " https://a.dev/x " } });
  fireEvent.click(importButton());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(submit).toHaveBeenCalledWith("https://a.dev/x");
  expect(screen.getByRole("status").textContent).toBe("Lien ajouté.");
});

test("l'annonce d'un import réussi s'efface seule, un échec reste même fenêtre fermée", async () => {
  vi.useFakeTimers();
  const send = () => {
    fireEvent.keyDown(window, { key: "i", ctrlKey: true });
    fireEvent.change(field(), { target: { value: "https://a.dev/x" } });
    fireEvent.click(importButton());
  };
  try {
    render(<Capture submit={ok("Lien ajouté.")} />);
    send();
    await act(async () => {});
    expect(screen.getByRole("status").textContent).toBe("Lien ajouté.");
    act(() => void vi.advanceTimersByTime(10_000));
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    let refuse = (_: { message: string; accepted: boolean }) => {};
    render(<Capture submit={() => new Promise((r) => (refuse = r))} />);
    send();
    fireEvent.keyDown(field(), { key: "Escape" });
    await act(async () => refuse({ message: "Page injoignable.", accepted: false }));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByRole("status").textContent).toBe("Page injoignable.");
  } finally {
    vi.useRealTimers();
  }
});

test("coller hors d'un champ ouvre la fenêtre sans rien envoyer", async () => {
  const submit = ok("");
  const submitImage = ok("Image ajoutée.");
  render(<Capture submit={submit} submitImage={submitImage} />);
  fireEvent.paste(document.body, { clipboardData: data({}, [image]) });
  expect(screen.getByRole("list", { name: "Fichiers à importer" }).textContent).toContain("capture.png");
  expect(submitImage).not.toHaveBeenCalled();
  fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true });
  await waitFor(() => expect(submitImage).toHaveBeenCalledWith("capture.png", image));
  expect(submit).not.toHaveBeenCalled();
});

test("un collage déjà traité par l'écran, ou fait dans un champ, est laissé tranquille", () => {
  render(<><input aria-label="ailleurs" /><Capture submit={ok("")} /></>);
  fireEvent.paste(screen.getByLabelText("ailleurs"), { clipboardData: data({ "text/plain": "a" }) });
  const handled = createEvent.paste(document.body, { clipboardData: data({ "text/plain": "a" }) });
  handled.preventDefault();
  fireEvent(document.body, handled);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("glisser-déposer un lien ou un PDF remplit la fenêtre sans envoyer", async () => {
  const submit = ok("");
  const submitPdf = ok("PDF importé.");
  render(<Capture submit={submit} submitPdf={submitPdf} />);
  fireEvent.drop(document.body, { dataTransfer: data({ "text/uri-list": "# titre\r\nhttps://a.dev/x", "text/plain": "Titre" }) });
  expect(field().value).toBe("https://a.dev/x");
  const pdf = new File(["%PDF"], "note.pdf", { type: "application/pdf" });
  pdf.arrayBuffer = async () => new ArrayBuffer(4);
  const exe = new File(["x"], "outil.exe", { type: "application/octet-stream" });
  expect(fireEvent.drop(document.body, { dataTransfer: data({}, [pdf, exe]) })).toBe(false);
  expect(screen.getByRole("alert").textContent).toContain("PDF");
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(importButton());
  await waitFor(() => expect(submitPdf).toHaveBeenCalledWith("note.pdf", new Uint8Array(4)));
});

test("un texte glissé depuis la page elle-même n'est pas capturé", () => {
  render(<Capture submit={ok("")} />);
  fireEvent.dragStart(document.body);
  fireEvent.drop(document.body, { dataTransfer: data({ "text/plain": "sélection" }) });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("en cas de refus la saisie est gardée ; Échap la conserve, Annuler l'efface", async () => {
  const submit = vi.fn(async () => ({ message: "Texte trop court.", accepted: false }));
  render(<Capture submit={submit} />);
  fireEvent.click(screen.getByRole("button", { name: "Capturer (Ctrl+I)" }));
  fireEvent.change(field(), { target: { value: "abc" } });
  fireEvent.click(importButton());
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Texte trop court."));
  fireEvent.keyDown(field(), { key: "Escape" });
  fireEvent.keyDown(window, { key: "i", ctrlKey: true });
  expect(field().value).toBe("abc");
  fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
  fireEvent.keyDown(window, { key: "i", ctrlKey: true });
  expect(field().value).toBe("");
});

test("fenêtre ouverte, la Boîte de réception n'importe pas le collage à la place", () => {
  const direct = ok("");
  render(<><InboxView load={async () => []} submit={ok("")} submitImage={direct} /><Capture submit={ok("")} submitImage={ok("")} /></>);
  fireEvent.keyDown(window, { key: "i", ctrlKey: true });
  const inDialog = screen.getByLabelText(/coller une capture ici/);
  fireEvent.paste(inDialog, { clipboardData: data({}, [image]) });
  fireEvent.paste(document.body, { clipboardData: data({}, [image]) });
  expect(direct).not.toHaveBeenCalled();
  expect(screen.getByRole("list", { name: "Fichiers à importer" }).children).toHaveLength(2);
});

test("un dépôt pendant l'envoi n'est pas effacé en silence", async () => {
  let finish!: () => void;
  const submit = vi.fn(() => new Promise<{ message: string; accepted: boolean }>((r) => (finish = () => r({ message: "ok", accepted: true }))));
  render(<Capture submit={submit} />);
  fireEvent.keyDown(window, { key: "i", ctrlKey: true });
  fireEvent.change(field(), { target: { value: "premier" } });
  fireEvent.click(importButton());
  fireEvent.drop(document.body, { dataTransfer: data({ "text/plain": "second" }) });
  expect(screen.getByRole("alert").textContent).toContain("recommence");
  expect(field().value).toBe("premier");
  finish();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("un lien bbl:// ne retient qu'une adresse web", () => {
  expect(parseCaptureLink("bbl://ajouter?url=https%3A%2F%2Fa.dev%2Fx%3Fq%3D1")).toBe("https://a.dev/x?q=1");
  expect(parseCaptureLink("bbl://ajouter/?url=https%3A%2F%2Fa.dev%2F%0Atexte")).toBe("https://a.dev/texte");
  for (const bad of ["bbl://ajouter?url=file%3A%2F%2F%2Fc%3A%2Fx", "bbl://ajouter?url=javascript%3Aalert(1)", "bbl://supprimer?url=https%3A%2F%2Fa.dev", "bbl://ajouter", "https://a.dev", "n'importe quoi"]) {
    expect(parseCaptureLink(bad)).toBeNull();
  }
});

test("les liens bbl:// attendent « Importer », un import chacun, y compris celui arrivé pendant l'envoi", async () => {
  let finish!: () => void;
  const submit = vi.fn((_: string) => new Promise<{ message: string; accepted: boolean }>((r) => (finish = () => r({ message: "ok", accepted: true }))));
  let send!: (link: string) => void;
  render(<Capture submit={submit} links={async (onLink) => ((send = onLink), () => {})} />);
  const link = (path: string) => act(() => send(`bbl://ajouter?url=https%3A%2F%2Fa.dev%2F${path}`));
  link("x");
  link("x");
  expect(screen.getByRole("list", { name: "Liens reçus" }).children).toHaveLength(1);
  expect(screen.getByRole("alert").textContent).toContain("vérifie");
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(importButton());
  link("y");
  await act(async () => finish());
  expect(submit.mock.calls).toEqual([["https://a.dev/x"]]);
  expect(screen.getByRole("list", { name: "Liens reçus" }).textContent).toContain("https://a.dev/y");
  expect(screen.getByRole("alert").textContent).toContain("pendant l'envoi");
  fireEvent.click(importButton());
  await act(async () => finish());
  expect(submit).toHaveBeenLastCalledWith("https://a.dev/y");
  expect(screen.queryByRole("dialog")).toBeNull();
});
