import type { ReactNode } from "react";
import { FigureDrawing, ICONS } from "../lesson/FigureView";
import { itemLook, type Look, type Scene, type SceneItem, type SceneKind } from "./script";

/** Même accent que les schémas du cours. */
const ACCENT = "#a5b4fc";
const LOOK: Record<Look, string> = {
  hidden: "video-item opacity-0 translate-y-2",
  active: "video-item video-active",
  shown: "video-item",
};

const Icon = ({ item, size = 52 }: { item: SceneItem; size?: number }) => {
  const Drawn = ICONS[item.icon];
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full border bg-[#1b2240]" style={{ width: size, height: size, borderColor: ACCENT, color: ACCENT }}>
      <Drawn size={size / 2} />
    </span>
  );
};
const Words = ({ item, className = "text-2xl" }: { item: SceneItem; className?: string }) => (
  <div className="min-w-0">
    <p className={`font-semibold ${className}`}>{item.label}</p>
    {item.detail && <p className="text-lg text-[var(--color-text-2)]">{item.detail}</p>}
  </div>
);

interface Drawing {
  scene: Scene;
  look(index: number): string;
  /** Dernière réplique atteinte. */
  last: boolean;
}

const Rows = ({ scene, look, mark }: Drawing & { mark(item: SceneItem, index: number): ReactNode }) => (
  <ol className="flex w-full flex-col gap-6">
    {scene.items.map((item, i) => <li key={i} className={`flex items-center gap-5 ${look(i)}`}>{mark(item, i)}<Words item={item} /></li>)}
  </ol>
);

const Points = (p: Drawing) => <Rows {...p} mark={(item) => <Icon item={item} />} />;

const Steps = (p: Drawing) => (
  <Rows {...p} mark={(_, i) => (
    <span aria-hidden className="flex size-13 shrink-0 items-center justify-center rounded-full bg-[#a5b4fc] text-2xl font-bold text-[#070a12]">{i + 1}</span>
  )} />
);

/** À gauche la scène de la vie courante, à droite ce qu'elle représente. */
const Analogy = ({ scene, look }: Drawing) => (
  <ul className="flex w-full flex-col gap-5">
    {scene.items.map((item, i) => (
      <li key={i} className={`grid grid-cols-[1fr_auto_1fr] items-center gap-5 ${look(i)}`}>
        <div className="flex items-center gap-4 rounded-xl border border-white/10 bg-white/5 p-4">
          <Icon item={item} /><p className="text-xl font-semibold">{item.label}</p>
        </div>
        <span aria-hidden className="text-3xl" style={{ color: ACCENT }}>{item.detail ? "≈" : ""}</span>
        <p className="text-xl text-[#c7d2fe]">{item.detail}</p>
      </li>
    ))}
  </ul>
);

const Compare = ({ scene, look }: Drawing) => (
  <div className="grid w-full auto-cols-fr grid-flow-col gap-6">
    {scene.items.map((item, i) => (
      <div key={i} className={`flex flex-col items-center gap-4 rounded-2xl border border-white/15 bg-white/5 p-7 text-center ${look(i)}`}>
        <p className="text-lg font-semibold text-[#c7d2fe]">{i === 0 ? "Avant" : "Après"}</p>
        <Icon item={item} size={68} /><Words item={item} />
      </div>
    ))}
  </div>
);

const Big = ({ scene, look }: Drawing) => (
  <div className="flex flex-col items-center gap-6 text-center">
    {scene.items.map((item, i) => (
      <div key={i} className={`flex flex-col items-center gap-5 ${look(i)}`}><Icon item={item} size={88} /><Words item={item} className="text-4xl leading-tight" /></div>
    ))}
  </div>
);

const Example = (p: Drawing) => (
  <div className="flex w-full flex-col gap-6">
    {/* Un extrait long reste entier à l'écran. */}
    <pre className={`rounded-xl border border-white/10 bg-black/40 p-6 font-mono whitespace-pre-wrap ${(p.scene.code ?? "").split("\n").length > 8 ? "text-sm leading-snug" : "text-lg leading-relaxed"}`}>{p.scene.code}</pre>
    <Points {...p} />
  </div>
);

/** Le schéma du cours ; ce qu'il faut remarquer arrive avec la dernière réplique. */
const FigureScene = ({ scene, look, last }: Drawing) => scene.figure && (
  <div className="flex w-full flex-col gap-5 text-lg [&_.text-sm]:text-base">
    {/* L'équivalent de l'analogie a sa propre scène. */}
    <FigureDrawing figure={{ ...scene.figure, nodes: scene.figure.nodes.map((n) => ({ ...n, everyday: null })) }} nodeClass={look} />
    <p className={`text-center text-lg text-[#c7d2fe] ${LOOK[last ? "shown" : "hidden"]}`}>{scene.figure.caption}</p>
  </div>
);

const DRAW: Record<SceneKind, (p: Drawing) => ReactNode> = {
  title: Big, callout: Big, points: Points, steps: Steps, analogy: Analogy, compare: Compare, example: Example, figure: FigureScene,
};

/** Dessine une scène telle qu'elle est pendant la réplique `beat`. */
export function SceneView({ scene, beat }: { scene: Scene; beat: number }) {
  const Drawn = DRAW[scene.kind];
  return (
    <div className="flex flex-col items-center gap-8">
      <h3 className={`text-center font-semibold ${scene.kind === "title" ? "text-5xl leading-tight" : "text-3xl"}`}>{scene.heading}</h3>
      <Drawn scene={scene} look={(i) => LOOK[itemLook(scene.beats, beat, i)]} last={beat >= scene.beats.length - 1} />
    </div>
  );
}
