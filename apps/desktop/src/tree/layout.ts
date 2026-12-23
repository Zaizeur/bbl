import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import { typologyMeta, type Tree } from "./tree-data";

/** Couleurs des diodes, identiques aux jetons `--color-diode-*` (WebGL ne lit pas le CSS). */
export const DIODE_HEX = {
  grey: "#6b7280", blue: "#60a5fa", green: "#34d399", yellow: "#facc15", orange: "#fb923c", red: "#f87171",
} as const;

export const EDGE_STYLE = {
  prerequisite: { label: "Prérequis", color: "#8b96b0", type: "arrow", size: 2 },
  neighbor: { label: "Voisine", color: "#3d4663", type: "line", size: 1.5 },
  replaces: { label: "Remplace", color: "#f87171", type: "arrow", size: 2 },
  variant_of: { label: "Variante de", color: "#a78bfa", type: "line", size: 1.5 },
} as const;

/** Graphe positionné : départ regroupé par typologie, puis ForceAtlas2. Même entrée, même dessin. */
export function buildGraph(tree: Tree): Graph {
  const graph = new Graph({ multi: true, type: "directed" });
  const groups = [...new Set(tree.skills.map((s) => s.typology))].sort();
  const rank = new Map<string, number>();
  for (const s of tree.skills) {
    const group = (groups.indexOf(s.typology) / groups.length) * 2 * Math.PI;
    const n = rank.get(s.typology) ?? 0;
    rank.set(s.typology, n + 1);
    // Spirale autour du centre du groupe, pour que deux nœuds ne partent jamais du même point.
    const r = 6 * Math.sqrt(n + 1);
    graph.addNode(s.id, {
      label: s.title,
      x: 100 * Math.cos(group) + r * Math.cos(n * 2.4),
      y: 100 * Math.sin(group) + r * Math.sin(n * 2.4),
      size: 11,
      color: DIODE_HEX[s.diode],
      ring: typologyMeta(s.typology).color,
      diode: s.diode,
    });
  }
  for (const e of tree.edges) {
    if (!graph.hasNode(e.fromId) || !graph.hasNode(e.toId)) continue;
    const { color, type, size } = EDGE_STYLE[e.type];
    graph.addDirectedEdge(e.fromId, e.toId, { color, type, size });
  }
  if (graph.order > 1) {
    forceAtlas2.assign(graph, {
      iterations: 120,
      settings: { ...forceAtlas2.inferSettings(graph), gravity: 0.6, scalingRatio: 80, adjustSizes: true },
    });
  }
  return graph;
}
