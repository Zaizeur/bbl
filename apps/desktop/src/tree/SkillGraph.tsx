import { createNodeBorderProgram } from "@sigma/node-border";
import { useEffect, useMemo, useRef } from "react";
import Sigma from "sigma";
import type { Diode } from "@bbl/contracts";
import { DIODE_META } from "../ui/Diode";
import { buildGraph } from "./layout";
import type { Tree } from "./tree-data";

/** Anneau = typologie, centre = diode. */
const SkillNode = createNodeBorderProgram({
  borders: [
    { size: { value: 0.22 }, color: { attribute: "ring" } },
    { size: { value: 0.1 }, color: { value: "#0e1424" } },
    { size: { fill: true }, color: { attribute: "color" } },
  ],
});
const DIM = "#232a3d";

export interface SkillGraphProps {
  tree: Tree;
  /** Nœuds mis en avant ; null = tous. */
  lit: Set<string> | null;
  selected: string | null;
  onSelect(id: string | null): void;
}

export default function SkillGraph({ tree, lit, selected, onSelect }: SkillGraphProps) {
  const container = useRef<HTMLDivElement>(null);
  const sigma = useRef<Sigma | null>(null);
  const graph = useMemo(() => buildGraph(tree), [tree]);
  // Lu par les réducteurs à chaque rendu, sans recréer le moteur.
  const view = useRef({ lit, selected, hovered: null as string | null });
  Object.assign(view.current, { lit, selected });

  useEffect(() => {
    const focus = () => {
      const id = view.current.hovered ?? view.current.selected;
      return id && graph.hasNode(id) ? id : null;
    };
    const isLit = (node: string) => {
      const id = focus();
      if (id) return node === id || graph.areNeighbors(node, id);
      return view.current.lit?.has(node) ?? true;
    };
    const renderer = new Sigma(graph, container.current!, {
      defaultNodeType: "skill",
      nodeProgramClasses: { skill: SkillNode },
      labelColor: { color: "#e8ecf4" },
      labelFont: "'Inter Variable', system-ui, sans-serif",
      labelSize: 13,
      // Zoom sémantique : les étiquettes apparaissent quand les nœuds sont assez grands à l'écran.
      labelRenderedSizeThreshold: 8,
      stagePadding: 40,
      defaultDrawNodeHover: (context, data) => {
        if (!data.label) return;
        context.font = "13px 'Inter Variable', system-ui, sans-serif";
        const x = data.x + data.size + 4;
        context.fillStyle = "#0e1424";
        context.fillRect(x - 4, data.y - 12, context.measureText(data.label).width + 12, 24);
        context.fillStyle = "#e8ecf4";
        context.fillText(data.label, x + 2, data.y + 4);
      },
      nodeReducer: (node, data) =>
        isLit(node) ? { ...data, highlighted: node === view.current.selected, forceLabel: focus() !== null } : { ...data, color: DIM, ring: DIM, label: "" },
      edgeReducer: (edge, data) => {
        const id = focus();
        const ends = graph.extremities(edge);
        return (id ? ends.includes(id) : ends.every(isLit)) ? data : { ...data, color: DIM };
      },
    });
    sigma.current = renderer;

    // Le symbole de chaque diode, pour ne pas dépendre de la couleur.
    const symbols = renderer.createCanvasContext("symbols", { style: { pointerEvents: "none" } }).getCanvases().symbols!;
    renderer.resize(true);
    renderer.on("afterRender", () => {
      const context = symbols.getContext("2d")!;
      const ratio = window.devicePixelRatio || 1;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, symbols.width, symbols.height);
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillStyle = "#070a12";
      graph.forEachNode((node, attributes) => {
        const data = renderer.getNodeDisplayData(node);
        if (!data || !isLit(node)) return;
        const size = renderer.scaleSize(data.size);
        if (size < 6) return;
        const { x, y } = renderer.framedGraphToViewport(data);
        context.font = `bold ${size}px system-ui, sans-serif`;
        context.fillText(DIODE_META[attributes.diode as Diode].symbol, x, y);
      });
    });
    renderer.on("enterNode", ({ node }) => {
      view.current.hovered = node;
      renderer.refresh({ skipIndexation: true });
    });
    renderer.on("leaveNode", () => {
      view.current.hovered = null;
      renderer.refresh({ skipIndexation: true });
    });
    renderer.on("clickNode", ({ node }) => onSelect(node));
    renderer.on("clickStage", () => onSelect(null));
    renderer.refresh();
    return () => {
      renderer.kill();
      sigma.current = null;
    };
  }, [graph]);

  useEffect(() => {
    sigma.current?.refresh({ skipIndexation: true });
  }, [lit, selected]);

  const zoom = (action: "animatedZoom" | "animatedUnzoom" | "animatedReset") => () => void sigma.current?.getCamera()[action]();
  return (
    <div className="relative h-[460px]">
      <div ref={container} aria-hidden className="absolute inset-0" />
      <div className="absolute right-0 bottom-0 flex gap-1 text-sm">
        <button type="button" aria-label="Zoomer" onClick={zoom("animatedZoom")} className="glass-2 size-8 rounded-lg">+</button>
        <button type="button" aria-label="Dézoomer" onClick={zoom("animatedUnzoom")} className="glass-2 size-8 rounded-lg">−</button>
        <button type="button" onClick={zoom("animatedReset")} className="glass-2 h-8 rounded-lg px-3">Recentrer</button>
      </div>
    </div>
  );
}
