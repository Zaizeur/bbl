import {
  BookOpen, Bot, Box, Brain, Building2, ChefHat, CircleCheck, CircleStop, Clock, Coins, Database, FileText, Folder, Funnel, Gauge, Key, Lock,
  Map as MapIcon, MessageSquare, Repeat, Search, Shield, Target, TriangleAlert, Truck, User, Users, Wrench, type LucideIcon,
} from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import type { Figure, FigureIcon } from "./course";

export const ICONS: Record<FigureIcon, LucideIcon> = {
  person: User, team: Users, robot: Bot, brain: Brain, message: MessageSquare, book: BookOpen, file: FileText, folder: Folder, database: Database,
  box: Box, truck: Truck, tool: Wrench, key: Key, lock: Lock, shield: Shield, clock: Clock, gauge: Gauge, money: Coins, search: Search,
  filter: Funnel, map: MapIcon, target: Target, repeat: Repeat, warning: TriangleAlert, check: CircleCheck, stop: CircleStop,
  kitchen: ChefHat, building: Building2,
};
type Node = Figure["nodes"][number];

/** Classe d'un élément selon son moment dans la vidéo ; dans le cours, tout est visible. */
const NodeClass = createContext<(node: Node) => string>(() => "");
const useNodeClass = () => useContext(NodeClass);

/** Accent des schémas : ni une couleur de diode, ni une couleur de typologie. */
const LINE = "#a5b4fc";

const Disc = ({ node, size = 44 }: { node: Node; size?: number }) => {
  const Icon = ICONS[node.icon];
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full border bg-[#1b2240]" style={{ width: size, height: size, borderColor: LINE, color: LINE }}>
      <Icon size={size / 2} />
    </span>
  );
};
const Words = ({ node, className = "" }: { node: Node; className?: string }) => (
  <div className={`min-w-0 ${className}`}>
    <p className="font-semibold">{node.label}</p>
    {node.detail && <p className="text-sm">{node.detail}</p>}
    {node.everyday && <p className="text-sm text-[#c7d2fe] italic">≈ {node.everyday}</p>}
  </div>
);
const Down = () => <span aria-hidden className="block w-11 text-center leading-none" style={{ color: LINE }}>↓</span>;

function Steps({ nodes }: { nodes: Node[] }) {
  const look = useNodeClass();
  return (
    <ol className="flex flex-col gap-1.5">
      {nodes.map((n, i) => (
        <li key={i} className={`flex flex-col gap-1.5 ${look(n)}`}>
          {i > 0 && <Down />}
          <div className="flex items-center gap-4"><Disc node={n} /><Words node={n} /></div>
        </li>
      ))}
    </ol>
  );
}

/** Anneau fléché, étapes numérotées, puis leur détail à côté. */
function Cycle({ nodes }: { nodes: Node[] }) {
  const look = useNodeClass();
  const size = 260, r = 92, c = size / 2;
  const at = (turn: number) => {
    const a = turn * 2 * Math.PI - Math.PI / 2;
    return [c + r * Math.cos(a), c + r * Math.sin(a)] as const;
  };
  // Arc entre deux pastilles, raccourci pour laisser voir la flèche.
  const gap = 30 / (2 * Math.PI * r);
  return (
    <div className="grid items-center gap-6 md:grid-cols-[260px_1fr]">
      <div aria-hidden className="relative mx-auto" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0">
          <defs><marker id="pointe" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8z" fill={LINE} /></marker></defs>
          {nodes.map((_, i) => {
            const [x1, y1] = at(i / nodes.length + gap);
            const [x2, y2] = at((i + 1) / nodes.length - gap);
            return <path key={i} d={`M${x1} ${y1}A${r} ${r} 0 0 1 ${x2} ${y2}`} fill="none" stroke={LINE} strokeWidth="2" markerEnd="url(#pointe)" />;
          })}
        </svg>
        {nodes.map((n, i) => {
          const [x, y] = at(i / nodes.length);
          return (
            <span key={i} className={`absolute ${look(n)}`} style={{ left: x - 22, top: y - 22 }}>
              <Disc node={n} />
              <span className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-[#a5b4fc] text-xs font-bold text-[#070a12]">{i + 1}</span>
            </span>
          );
        })}
      </div>
      <ol className="flex flex-col gap-3">
        {nodes.map((n, i) => <li key={i} className={`flex gap-2 ${look(n)}`}><span aria-hidden className="font-semibold text-[#a5b4fc]">{i + 1}.</span><Words node={n} /></li>)}
      </ol>
    </div>
  );
}

function Compare({ nodes }: { nodes: Node[] }) {
  const look = useNodeClass();
  const groups = [...new Set(nodes.map((n) => n.group))];
  return (
    <div className="grid gap-3 md:auto-cols-fr md:grid-flow-col">
      {groups.map((g) => (
        <div key={g} className="flex flex-col gap-4 rounded-xl border border-white/15 bg-white/5 p-4">
          <h4 className="border-b border-white/15 pb-2 text-center font-semibold text-[#c7d2fe]">{g}</h4>
          {nodes.filter((n) => n.group === g).map((n, i) => <div key={i} className={`flex gap-3 ${look(n)}`}><Disc node={n} size={36} /><Words node={n} /></div>)}
        </div>
      ))}
    </div>
  );
}

/** Du plus faible au plus fort : la longueur donne l'ordre, pas une mesure. */
function Scale({ nodes }: { nodes: Node[] }) {
  const look = useNodeClass();
  return (
    <ol className="flex flex-col gap-3">
      {nodes.map((n, i) => (
        <li key={i} className={`grid items-center gap-x-4 gap-y-1 md:grid-cols-[2fr_3fr] ${look(n)}`}>
          <div aria-hidden className="flex h-11 items-center justify-end rounded-full"
            style={{ width: `${30 + (70 * (i + 1)) / nodes.length}%`, background: `linear-gradient(90deg, transparent, ${LINE}66)` }}>
            <Disc node={n} />
          </div>
          <Words node={n} />
        </li>
      ))}
    </ol>
  );
}

/** La base est donnée en premier et dessinée en bas. */
function Layers({ nodes }: { nodes: Node[] }) {
  const look = useNodeClass();
  return (
    <ol className="flex flex-col-reverse gap-1.5">
      {nodes.map((n, i) => (
        <li key={i} className={`mx-auto flex items-center gap-4 rounded-lg border border-white/15 px-4 py-3 ${look(n)}`}
          style={{ width: `${100 - (i * 24) / nodes.length}%`, background: `rgba(165,180,252,${0.2 - (0.14 * i) / nodes.length})` }}>
          <Disc node={n} /><Words node={n} />
        </li>
      ))}
    </ol>
  );
}

function Branches({ nodes }: { nodes: Node[] }) {
  const look = useNodeClass();
  const [trunk, ...rest] = nodes;
  return (
    <div className="grid items-center gap-4 md:grid-cols-[2fr_3fr]">
      <div className={`flex flex-col items-center gap-2 rounded-xl border bg-white/5 p-4 text-center ${look(trunk!)}`} style={{ borderColor: LINE }}>
        <Disc node={trunk!} size={56} /><Words node={trunk!} />
      </div>
      <ul className="flex flex-col gap-3 border-l-2 py-2" style={{ borderColor: LINE }}>
        {rest.map((n, i) => (
          <li key={i} className={`flex items-center gap-3 ${look(n)}`}>
            <span aria-hidden className="flex items-center" style={{ color: LINE }}><span className="h-0.5 w-5 bg-current" />▸</span>
            <Disc node={n} size={36} /><Words node={n} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const DRAW: Record<Figure["kind"], (p: { nodes: Node[] }) => ReactNode> = {
  steps: Steps, cycle: Cycle, compare: Compare, scale: Scale, layers: Layers, branches: Branches,
};

/** Le schéma seul, dont `nodeClass` peut cacher ou souligner chaque élément. */
export function FigureDrawing({ figure, nodeClass }: { figure: Figure; nodeClass(index: number): string }) {
  const Drawing = DRAW[figure.kind];
  return <NodeClass.Provider value={(n) => nodeClass(figure.nodes.indexOf(n))}><Drawing nodes={figure.nodes} /></NodeClass.Provider>;
}

/** Dessine un schéma décrit en données par l'Auteur ; tout le sens est aussi dans le texte. */
export function FigureView({ figure, sources }: { figure: Figure; sources: ReactNode }) {
  const Drawing = DRAW[figure.kind];
  return (
    <figure aria-label={figure.title} className="flex flex-col gap-5 rounded-2xl border border-white/10 bg-black/25 p-5">
      <p className="text-center font-semibold">
        {figure.title}
        {figure.doubt && <span className="ml-2 rounded-full border border-amber-300/60 px-2 py-0.5 text-xs font-normal">Non confirmé par tes sources</span>}
      </p>
      <Drawing nodes={figure.nodes} />
      <figcaption className="text-center text-sm text-[var(--color-text-2)]">
        {figure.caption}{sources}
        {figure.nodes.some((n) => n.everyday) && <span className="mt-1 block text-xs">≈ : l’équivalent dans l’image du dessus.</span>}
      </figcaption>
    </figure>
  );
}
