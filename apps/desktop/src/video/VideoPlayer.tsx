import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { SceneView } from "./SceneView";
import { videoMs, type Scene } from "./script";
import { findVoice, silentSpeaker, systemSpeaker, type Speaker } from "./speech";

/** Scène de taille fixe, agrandie ou réduite d'un bloc : le même cadre partout, comme une vraie vidéo. */
const WIDTH = 1000;
const HEIGHT = 580;
const MARGIN = 36;
/** Les schémas du cours sont dessinés pour la lecture : agrandis, ils se lisent de loin. */
const FIGURE_ZOOM = 1.3;
const RATES = [1, 1.25, 1.5, 0.8];
const buttonClass = "rounded-lg px-3 py-2 text-sm glass-2 disabled:opacity-40";

function Stage({ children, content, zoom }: { children: ReactNode; content: unknown; zoom: number }) {
  const frame = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth, clientHeight } = frame.current!;
      if (clientWidth) setScale(Math.min(clientWidth / WIDTH, clientHeight / HEIGHT));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  // Une scène chargée est réduite pour tenir dans le cadre. offsetHeight ignore les échelles déjà appliquées.
  useLayoutEffect(() => {
    const height = inner.current!.offsetHeight;
    setFit(height ? Math.min(zoom, (HEIGHT - 2 * MARGIN) / height) : zoom);
  }, [content]);
  return (
    <div ref={frame} className="relative min-h-0 w-full flex-1 overflow-hidden rounded-xl bg-[var(--color-bg-0)]" style={{ aspectRatio: `${WIDTH} / ${HEIGHT}` }}>
      <div className="absolute top-1/2 left-1/2 flex items-center justify-center" style={{ width: WIDTH, height: HEIGHT, transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div ref={inner} className="shrink-0" style={{ width: (WIDTH - 2 * MARGIN) / zoom, transform: `scale(${fit})` }}>{children}</div>
      </div>
    </div>
  );
}

const clock = (ms: number) => `${Math.floor(ms / 60_000)} min ${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}`;
const ACT: Record<Scene["act"], string> = { theory: "Comprendre", practice: "Préparer la pratique" };

export interface VideoPlayerProps {
  scenes: Scene[];
  /** Mentions sous le cadre pour une scène : sources, « à tester ». */
  note?(scene: Scene): ReactNode;
  /** Voix à utiliser, ou null s'il n'y en a pas. */
  loadSpeaker?(): Promise<Speaker | null>;
}

const defaultSpeaker = async () => {
  const voice = await findVoice();
  return voice && systemSpeaker(voice);
};

/** Joue une vidéo décrite en scènes : la voix mène, l'image suit réplique par réplique. */
export function VideoPlayer({ scenes, note, loadSpeaker = defaultSpeaker }: VideoPlayerProps) {
  const [at, setAt] = useState({ scene: 0, beat: 0 });
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [rate, setRate] = useState(1);
  const [muted, setMuted] = useState(false);
  /** undefined : recherche en cours ; null : aucune voix française sur la machine. */
  const [speaker, setSpeaker] = useState<Speaker | null | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    loadSpeaker().catch(() => null).then((s) => live && setSpeaker(s));
    return () => {
      live = false;
    };
  }, []);

  const scene = scenes[at.scene]!;
  useEffect(() => {
    if (!playing || speaker === undefined) return;
    return ((!muted && speaker) || silentSpeaker).speak(scene.beats[at.beat]!.say, rate, () => {
      if (at.beat + 1 < scene.beats.length) setAt({ scene: at.scene, beat: at.beat + 1 });
      else if (at.scene + 1 < scenes.length) setAt({ scene: at.scene + 1, beat: 0 });
      else {
        setPlaying(false);
        setEnded(true);
      }
    });
  }, [playing, speaker, muted, rate, at, scenes]);

  const goTo = (index: number) => {
    setEnded(false);
    setAt({ scene: Math.max(0, Math.min(scenes.length - 1, index)), beat: 0 });
  };
  const toggle = () => {
    if (ended) goTo(0);
    setPlaying(!playing);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Sur un bouton ou un chapitre, la barre d'espace garde son rôle habituel.
    if (e.key === " " && e.target === e.currentTarget) toggle();
    else if (e.key === "ArrowRight") goTo(at.scene + 1);
    else if (e.key === "ArrowLeft") goTo(at.scene - 1);
    else return;
    e.preventDefault();
  };
  const fullscreen = () => void (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())?.catch(() => {});

  const elapsed = videoMs(scenes.slice(0, at.scene)) + videoMs([{ ...scene, beats: scene.beats.slice(0, ended ? undefined : at.beat) }]);
  const total = videoMs(scenes);

  return (
    <div className="flex flex-col gap-4">
      <div ref={root} role="group" aria-label="Lecteur vidéo" tabIndex={0} onKeyDown={onKeyDown} className="flex flex-col gap-3 rounded-xl bg-[var(--color-bg-1)] p-3">
        <Stage content={scene} zoom={scene.kind === "figure" ? FIGURE_ZOOM : 1}><SceneView key={at.scene} scene={scene} beat={at.beat} /></Stage>
        <div className="flex min-h-5 flex-wrap gap-2 text-xs text-[var(--color-text-2)]"><span>{ACT[scene.act]}</span>{note?.(scene)}</div>
        <p className="min-h-14 text-center text-lg leading-snug">{scene.beats[at.beat]!.say}</p>
        <div aria-hidden className="h-1 overflow-hidden rounded bg-white/10"><div className="h-full bg-[#a5b4fc]" style={{ width: `${(100 * elapsed) / total}%` }} /></div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={buttonClass} onClick={toggle}>{playing ? "Pause" : ended ? "Revoir" : "Lire"}</button>
          <button type="button" className={buttonClass} disabled={at.scene === 0} onClick={() => goTo(at.scene - 1)}>Scène précédente</button>
          <button type="button" className={buttonClass} disabled={at.scene === scenes.length - 1} onClick={() => goTo(at.scene + 1)}>Scène suivante</button>
          <button type="button" className={buttonClass} aria-label={`Vitesse : ${rate}`} onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length]!)}>Vitesse × {String(rate).replace(".", ",")}</button>
          {speaker && <button type="button" className={buttonClass} aria-pressed={muted} onClick={() => setMuted(!muted)}>{muted ? "Remettre la voix" : "Couper la voix"}</button>}
          <button type="button" className={buttonClass} onClick={fullscreen}>Plein écran</button>
          <span className="ml-auto text-xs text-[var(--color-text-2)]">Scène {at.scene + 1} sur {scenes.length} · environ {clock(total / rate)}</span>
        </div>
      </div>
      {speaker === null && (
        <p role="status" className="text-sm">
          Aucune voix française n’est installée sur ce PC : la vidéo défile avec ses sous-titres. Pour l’entendre, ajoute une voix française dans les paramètres de Windows (Heure et langue, puis Voix), puis relance BBL.
        </p>
      )}
      <nav aria-label="Chapitres">
        <ol className="flex flex-wrap gap-2">
          {scenes.map((s, i) => (
            <li key={i}>
              <button type="button" aria-current={i === at.scene ? "step" : undefined} onClick={() => goTo(i)}
                className={`rounded-full border px-3 py-1 text-xs ${i === at.scene ? "border-[#a5b4fc] text-[#c7d2fe]" : "border-white/15 text-[var(--color-text-2)]"}`}>
                {i + 1}. {s.heading}
              </button>
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}
