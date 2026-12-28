import type { LinkRelation } from "@bbl/import";
import type { SkillEdge } from "@bbl/contracts";
import { useState } from "react";
import type { TreeSkill } from "./tree-data";

/** Groupes de liens que l'on peut retirer à la main ; les remplacements et variantes ne se touchent pas ici. */
export const LINK_GROUPS = ["Prérequis", "Débloque", "Voisines"];

export interface SkillLinksProps {
  skill: TreeSkill;
  others: TreeSkill[];
  edges: SkillEdge[];
  /** `replace` à faux : refuse de toucher à un lien déjà là. */
  link(self: string, other: string, relation: LinkRelation | null, replace?: boolean): Promise<void>;
  onDone(): void;
}

const LABELS: Record<LinkRelation, string> = {
  needed_first: "à savoir avant celle-ci",
  builds_on_this: "à apprendre après celle-ci",
  neighbor: "voisine",
};

/** Le lien actuel entre deux compétences, vu depuis `self`. */
function relationOf(edges: SkillEdge[], self: string, other: string): LinkRelation | null {
  const has = (type: SkillEdge["type"], from: string, to: string) => edges.some((e) => e.type === type && e.fromId === from && e.toId === to);
  if (has("prerequisite", other, self)) return "needed_first";
  if (has("prerequisite", self, other)) return "builds_on_this";
  return has("neighbor", self, other) || has("neighbor", other, self) ? "neighbor" : null;
}

/** Ajouter un lien, ou corriger celui qui existe : choisir une compétence, puis ce qu'elle est pour celle-ci. */
export function SkillLinks({ skill, others, edges, link, onDone }: SkillLinksProps) {
  const [other, setOther] = useState("");
  const [relation, setRelation] = useState<LinkRelation>("needed_first");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // La compétence choisie peut avoir disparu (fusion) : on ne la garde pas.
  const target = others.find((s) => s.id === other);
  const current = target ? relationOf(edges, skill.id, target.id) : null;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await link(skill.id, other, relation);
      setOther("");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  if (others.length === 0) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-white/10 pt-3">
      <label className="flex flex-col gap-1 text-sm">
        Relier à
        <select value={target ? other : ""} onChange={(e) => {
          setOther(e.target.value);
          setRelation(relationOf(edges, skill.id, e.target.value) ?? "needed_first");
          setError(null);
        }} className="rounded-lg bg-black/40 p-2">
          <option value="">Choisir…</option>
          {others.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Cette autre compétence est
        <select value={relation} onChange={(e) => { setRelation(e.target.value as LinkRelation); setError(null); }} className="rounded-lg bg-black/40 p-2">
          {Object.entries(LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {current && <p className="text-xs text-[var(--color-text-2)]">Lien actuel : {LABELS[current]}. Il sera remplacé.</p>}
      <button type="button" disabled={!target || busy || relation === current} onClick={() => void save()}
        className="self-start rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">{current ? "Corriger le lien" : "Ajouter le lien"}</button>
      {error && <p role="alert" className="text-sm">{error}</p>}
    </div>
  );
}
