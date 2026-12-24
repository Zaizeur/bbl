import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Figure } from "../lesson/course";
import { itemLook, SceneKind, videoMs, type Scene } from "./script";
import { findVoice, pickVoice, systemSpeaker, type Speaker } from "./speech";
import { SceneView } from "./SceneView";
import { VideoPlayer } from "./VideoPlayer";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const node = (label: string) => ({ icon: "book" as const, label, detail: null, everyday: "un marque-page", group: null });
const figure: Figure = { kind: "steps", title: "Schéma", nodes: [node("Nœud 1"), node("Nœud 2")], caption: "À remarquer", claimIds: ["c1"], quote: null };
const item = (label: string) => ({ icon: "book" as const, label, detail: "Détail" });
const scene = (over: Partial<Scene> = {}): Scene => ({
  act: "theory", kind: "points", heading: "Le préfixe", items: [item("Un"), item("Deux")], figure: null, code: null, support: [],
  beats: [{ say: "Voici un.", item: 0 }, { say: "Voici deux.", item: 1 }], ...over,
});
const SCENES = [scene(), scene({ act: "practice", kind: "steps", heading: "À toi", beats: [{ say: "Fin.", item: null }] })];

/** Voix de test : la réplique finit quand le test le décide. */
function fakeSpeaker() {
  const said: string[] = [];
  let end: (() => void) | null = null;
  const speaker: Speaker = {
    speak: (text, _rate, onEnd) => {
      said.push(text);
      end = onEnd;
      return () => (end = null);
    },
  };
  return { said, speaker, speaking: () => end !== null, finish: () => act(() => end?.()) };
}
const open = async (speaker: Speaker | null) => {
  render(<VideoPlayer scenes={SCENES} loadSpeaker={async () => speaker} />);
  await act(async () => {});
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

test("un élément apparaît avec sa réplique, au plus tard avec la dernière", () => {
  const beats = [{ say: "a", item: null }, { say: "b", item: 0 }, { say: "c", item: null }];
  expect([0, 1, 2].map((b) => itemLook(beats, b, 0))).toEqual(["hidden", "active", "shown"]);
  expect([0, 1, 2].map((b) => itemLook(beats, b, 1))).toEqual(["hidden", "hidden", "shown"]);
});

test.each(SceneKind.options)("le gabarit « %s » montre tout son texte à la fin", (kind) => {
  render(<SceneView scene={scene({ kind, figure: kind === "figure" ? figure : null, code: kind === "example" ? "claude -p" : null })} beat={1} />);
  expect(screen.getByRole("heading", { name: "Le préfixe" })).toBeTruthy();
  for (const text of kind === "figure" ? ["Nœud 1", "Nœud 2", "À remarquer"] : ["Un", "Deux", ...(kind === "example" ? ["claude -p"] : [])]) {
    expect(screen.getByText(text).closest(".opacity-0")).toBeNull();
  }
});

test("un élément de schéma reste caché jusqu'à sa réplique", () => {
  render(<SceneView scene={scene({ kind: "figure", figure })} beat={0} />);
  expect(screen.getByText("Nœud 1").closest(".video-active")).toBeTruthy();
  expect(screen.getByText("Nœud 2").closest(".opacity-0")).toBeTruthy();
});

test("la voix mène : réplique, scène suivante, fin, puis revoir", async () => {
  const v = fakeSpeaker();
  await open(v.speaker);
  expect(v.said).toEqual([]);
  click("Lire");
  v.finish();
  v.finish();
  expect(v.said).toEqual(["Voici un.", "Voici deux.", "Fin."]);
  expect(screen.getByText("Préparer la pratique")).toBeTruthy();
  v.finish();
  click("Revoir");
  expect(v.said.at(-1)).toBe("Voici un.");
});

test("une pause coupe la voix et reprend la même réplique", async () => {
  const v = fakeSpeaker();
  await open(v.speaker);
  click("Lire");
  v.finish();
  click("Pause");
  expect(v.speaking()).toBe(false);
  click("Lire");
  expect(v.said).toEqual(["Voici un.", "Voici deux.", "Voici deux."]);
});

test("clavier et chapitres ; quitter l'écran coupe la voix", async () => {
  const v = fakeSpeaker();
  await open(v.speaker);
  const player = screen.getByRole("group", { name: "Lecteur vidéo" });
  fireEvent.keyDown(player, { key: " " });
  expect(v.said).toEqual(["Voici un."]);
  fireEvent.keyDown(player, { key: "ArrowRight" });
  expect(v.said.at(-1)).toBe("Fin.");
  click("1. Le préfixe");
  expect(v.said.at(-1)).toBe("Voici un.");
  cleanup();
  expect(v.speaking()).toBe(false);
});

test("sans voix française, la vidéo défile en silence et le dit", async () => {
  await open(null);
  expect(screen.getByRole("status").textContent).toContain("Aucune voix française");
  vi.useFakeTimers();
  click("Lire");
  act(() => void vi.advanceTimersByTime(videoMs([SCENES[0]!]) / 2 + 10));
  expect(screen.getByText("Voici deux.")).toBeTruthy();
});

const voice = (lang: string, localService = true) => ({ lang, localService, name: lang }) as SpeechSynthesisVoice;

test("choisit une voix française locale, jamais une voix en ligne", async () => {
  expect(pickVoice([voice("en-US"), voice("fr-FR", false)])).toBeNull();
  expect(pickVoice([voice("fr-CA"), voice("fr_FR")])!.lang).toBe("fr_FR");
  expect(pickVoice([voice("fr-CA")])!.lang).toBe("fr-CA");
  expect(await findVoice(undefined)).toBeNull();
});

test("les voix arrivées en retard sont prises", async () => {
  const synth = Object.assign(new EventTarget(), { list: [] as SpeechSynthesisVoice[], getVoices() { return this.list; } });
  const found = findVoice(synth as unknown as SpeechSynthesis);
  synth.list = [voice("fr-FR")];
  synth.dispatchEvent(new Event("voiceschanged"));
  expect((await found)!.lang).toBe("fr-FR");
});

describe("voix du système", () => {
  let said: { text: string; onend?: () => void; onerror?: () => void }[];
  const synth = { speaking: false, pending: false, cancel: vi.fn(), speak: (u: never) => void said.push(u) };
  beforeEach(() => {
    said = [];
    synth.speaking = false;
    vi.useFakeTimers();
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
  });
  const speak = (onEnd: () => void) => systemSpeaker(voice("fr-FR"), synth as unknown as SpeechSynthesis).speak("Bonjour.", 1, onEnd);

  test("finit une seule fois, même si l'événement de fin se perd", () => {
    const onEnd = vi.fn();
    speak(onEnd);
    synth.speaking = true;
    vi.advanceTimersByTime(3000);
    expect(onEnd).not.toHaveBeenCalled();
    synth.speaking = false;
    vi.advanceTimersByTime(3000);
    said[0]!.onend!();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  test("une panne laisse la réplique à l'écran le temps de la lire", () => {
    const onEnd = vi.fn();
    speak(onEnd);
    said[0]!.onerror!();
    expect(onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  test("une réplique interrompue n'avance pas la vidéo", () => {
    const onEnd = vi.fn();
    const stop = speak(onEnd);
    stop();
    said[0]!.onerror!();
    vi.advanceTimersByTime(10_000);
    expect(onEnd).not.toHaveBeenCalled();
  });
});
