import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { App } from "../App";
import { ClaudeCodeProvider } from "../llm/claude-code-provider";
import type { UpdateBackend } from "./updates";

const start = () => localStorage.setItem("bbl.onboarding.v1", JSON.stringify({ done: true, demoMode: true, profile: null }));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const backend = (over: Partial<UpdateBackend> = {}) => ({
  version: async () => "0.1.0",
  configured: async () => true,
  check: vi.fn(async () => ({ version: "0.1.9", download: async () => {}, install: vi.fn(async () => {}) })),
  ...over,
});

test("une nouvelle version s’annonce, et s’installe seulement au clic", async () => {
  start();
  const install = vi.fn(async () => {});
  render(<App updates={backend({ check: vi.fn(async () => ({ version: "0.1.9", download: async () => {}, install })) })} />);
  const go = await screen.findByRole("button", { name: "Mettre à jour" });
  expect(install).not.toHaveBeenCalled();
  fireEvent.click(go);
  await vi.waitFor(() => expect(install).toHaveBeenCalledOnce());
});

test("Claude au travail : la mise à jour, qui fermerait l’app, attend qu’il ait fini", async () => {
  start();
  const install = vi.fn(async () => {});
  let finish = () => {};
  const provider = new ClaudeCodeProvider((() => new Promise((done) => (finish = () => done({ error: "cancelled" })))) as never, { record: () => {} });
  const call = provider.call({ agent: "author", promptVersion: "p", route: { model: "sonnet", effort: "low", enabled: true }, systemPrompt: "s", input: "i", schema: z.object({}) });
  render(<App updates={backend({ check: vi.fn(async () => ({ version: "0.1.9", download: async () => {}, install })) })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Mettre à jour" }));
  expect(await screen.findByText(/Claude travaille encore/)).toBeTruthy();
  expect(install).not.toHaveBeenCalled();
  finish();
  await call;
  fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
  await vi.waitFor(() => expect(install).toHaveBeenCalledOnce());
});

test("Claude se remet au travail pendant le téléchargement : l’installeur, qui ferme l’app, n’est pas lancé", async () => {
  start();
  const install = vi.fn(async () => {});
  let finish = () => {};
  let call: Promise<unknown> = Promise.resolve();
  const provider = new ClaudeCodeProvider((() => new Promise((done) => (finish = () => done({ error: "cancelled" })))) as never, { record: () => {} });
  const download = vi.fn(async () => {
    call = provider.call({ agent: "author", promptVersion: "p", route: { model: "sonnet", effort: "low", enabled: true }, systemPrompt: "s", input: "i", schema: z.object({}) });
  });
  render(<App updates={backend({ check: vi.fn(async () => ({ version: "0.1.9", download, install })) })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Mettre à jour" }));
  expect(await screen.findByText(/Claude travaille encore/)).toBeTruthy();
  expect(download).toHaveBeenCalledOnce();
  expect(install).not.toHaveBeenCalled();
  finish();
  await call;
});

test("installation ratée : le bandeau reste, avec l’erreur et un nouvel essai", async () => {
  start();
  const install = vi.fn(async () => Promise.reject(new Error("signature")));
  render(<App updates={backend({ check: vi.fn(async () => ({ version: "0.1.9", download: async () => {}, install })) })} />);
  fireEvent.click(await screen.findByRole("button", { name: "Mettre à jour" }));
  expect((await screen.findByText(/Mise à jour impossible/)).textContent).toContain("signature");
  fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
  await vi.waitFor(() => expect(install).toHaveBeenCalledTimes(2));
});

test("vérification coupée : aucun appel au démarrage, le bouton reste disponible", async () => {
  start();
  const check = vi.fn(async () => ({ version: "0.1.9", download: async () => {}, install: async () => {} }));
  const b = backend({ check });
  const first = render(<App updates={b} />);
  fireEvent.click(screen.getByRole("button", { name: "Réglages" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Vérifier à l’ouverture de l’app" }));
  first.unmount();
  check.mockClear();
  render(<App updates={b} />);
  fireEvent.click(screen.getByRole("button", { name: "Réglages" }));
  const manual = await screen.findByRole("button", { name: "Vérifier maintenant" });
  expect(check).not.toHaveBeenCalled();
  fireEvent.click(manual);
  expect(await screen.findByRole("button", { name: "Installer 0.1.9" })).toBeTruthy();
});

test("hors ligne au démarrage : silence ; à la demande : l’erreur s’affiche", async () => {
  start();
  const b = backend({ check: vi.fn(async () => Promise.reject(new Error("réseau"))) });
  render(<App updates={b} />);
  fireEvent.click(screen.getByRole("button", { name: "Réglages" }));
  const manual = await screen.findByRole("button", { name: "Vérifier maintenant" });
  expect(screen.queryByText(/Vérification impossible/)).toBeNull();
  fireEvent.click(manual);
  expect(await screen.findByText(/Vérification impossible/)).toBeTruthy();
});

test("build sans mise à jour configurée : aucun appel réseau", async () => {
  start();
  const b = backend({ configured: async () => false });
  render(<App updates={b} />);
  fireEvent.click(screen.getByRole("button", { name: "Réglages" }));
  expect(await screen.findByText(/ne sont pas activées/)).toBeTruthy();
  expect(b.check).not.toHaveBeenCalled();
});
