import { DIODES, type Diode as DiodeColor } from "@bbl/contracts";
import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { Diode, DIODE_META } from "../ui/Diode";
import { GlassPanel } from "../ui/GlassPanel";
import { EDGE_STYLE } from "./layout";
import type { LinkFinder } from "./link-finder";
import { pathTo } from "./path";
import { LinkProposalsPanel } from "./LinkProposalsPanel";
import { SkillActions, type SkillActionsProps } from "./SkillActions";
import { LINK_GROUPS, SkillLinks, type SkillLinksProps } from "./SkillLinks";
import type { SkillGraphProps } from "./SkillGraph";
import { typologyMeta, type Tree, type TreeSkill } from "./tree-data";

// sigma.js exige WebGL dès son import : chargé seulement quand le graphe s'affiche.
const LazyGraph = lazy(() => import("./SkillGraph"));

/** Sans WebGL (pilote bloqué, bureau à distance), sigma lève une erreur : la liste reste utilisable. */
class GraphBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed
      ? <p role="alert" className="p-3 text-sm">Le graphe ne peut pas s’afficher sur cette machine. La liste ci-dessous reste disponible.</p>
      : this.props.children;
  }
}

const Ring = ({ color }: { color: string }) => (
  <span aria-hidden className="inline-block size-3 shrink-0 rounded-full border-2" style={{ borderColor: color }} />
);

/** Liens d'une compétence, lus dans le sens « ce qu'il me faut » puis « ce que ça débloque ». */
export function relations(tree: Tree, id: string): { title: string; skills: TreeSkill[] }[] {
  const byId = new Map(tree.skills.map((s) => [s.id, s]));
  const pick = (ids: string[]) => [...new Set(ids)].flatMap((i) => byId.get(i) ?? []);
  const of = (type: string) => tree.edges.filter((e) => e.type === type);
  const both = (type: string) => pick(of(type).flatMap((e) => (e.fromId === id ? [e.toId] : e.toId === id ? [e.fromId] : [])));
  return [
    { title: "Prérequis", skills: pick(of("prerequisite").filter((e) => e.toId === id).map((e) => e.fromId)) },
    { title: "Débloque", skills: pick(of("prerequisite").filter((e) => e.fromId === id).map((e) => e.toId)) },
    { title: "Voisines", skills: both("neighbor") },
    { title: "Remplace", skills: pick(of("replaces").filter((e) => e.fromId === id).map((e) => e.toId)) },
    { title: "Remplacée par", skills: pick(of("replaces").filter((e) => e.toId === id).map((e) => e.fromId)) },
    { title: "Variantes", skills: both("variant_of") },
  ].filter((r) => r.skills.length > 0);
}

export interface TreeViewProps {
  load(): Promise<Tree>;
  Graph?: React.ComponentType<SkillGraphProps>;
  /** Ouvre le cours d'une compétence, absent de l'arbre de démonstration. */
  onOpenCourse?(skillId: string): void;
  /** Ouvre l'atelier d'une compétence, absent de l'arbre de démonstration. */
  onOpenProject?(skillId: string): void;
  /** Liens, retrait et fusion, absents de l'arbre de démonstration. */
  edit?: Pick<SkillActionsProps, "retire" | "merge"> & Pick<SkillLinksProps, "link">;
  /** Liens proposés par Claude à la demande, avec `edit`. */
  finder?: LinkFinder;
  /** Compétence à montrer, choisie dans la recherche. */
  focus?: { id: string } | null;
  onFocused?(): void;
}

export function TreeView({ load, Graph = LazyGraph, edit, finder, onOpenCourse, onOpenProject, focus, onFocused }: TreeViewProps) {
  const [tree, setTree] = useState<Tree | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<DiodeColor | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const reload = () => load().then(setTree, (e: unknown) => setError(String(e)));
  useEffect(() => {
    void reload();
  }, []);
  useEffect(() => {
    if (!focus) return;
    setSelected(focus.id);
    setFilter(null);
    // La compétence vient peut-être d'être créée : on relit l'arbre.
    void reload();
    onFocused?.();
  }, [focus]);
  const lit = useMemo(
    () => (tree && filter ? new Set(tree.skills.filter((s) => s.diode === filter).map((s) => s.id)) : null),
    [tree, filter]);

  if (error) return <p role="alert" className="px-2 text-sm">Base locale indisponible : {error}</p>;
  if (!tree) return <p className="px-2 text-sm">Chargement de l’arbre…</p>;

  const skill = tree.skills.find((s) => s.id === selected) ?? null;
  const typologies = [...new Set(tree.skills.map((s) => s.typology))];
  const path = skill && !skill.acquired && !tree.demo ? pathTo(tree, skill.id) : [];
  const button = (s: TreeSkill) => (
    <button key={s.id} type="button" aria-pressed={s.id === selected} onClick={() => { setSelected(s.id); setLinkError(null); }}
      className={`flex items-center gap-2 rounded-lg px-2 py-1 text-left text-sm ${s.id === selected ? "bg-white/10" : "hover:bg-white/5"}`}>
      <Diode color={s.diode} size={16} />
      {s.title}
    </button>
  );

  const unlink = async (from: string, other: string) => {
    setLinkError(null);
    try {
      await edit!.link(from, other, null);
      finder?.drop(from, other);
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : String(e));
    }
    await reload();
  };

  return (
    <div className="flex flex-col gap-4">
      {tree.demo && (
        <p role="status" className="glass-2 rounded-xl px-4 py-2 text-sm">
          Arbre de démonstration : aucune compétence n’est encore enregistrée. Ces exemples disparaîtront dès la première.
        </p>
      )}
      <div role="group" aria-label="Filtrer par état" className="flex flex-wrap items-center gap-2 px-2">
        {[...DIODES].reverse().map((color) => (
          <button key={color} type="button" aria-pressed={filter === color}
            onClick={() => {
              setFilter(filter === color ? null : color);
              setSelected(null);
            }}
            className={`flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${filter === color ? "border-white/60 bg-white/10" : "border-white/10"}`}>
            <span aria-hidden><Diode color={color} size={14} /></span>
            {DIODE_META[color].label} ({tree.skills.filter((s) => s.diode === color).length})
          </button>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_18rem]">
        <GlassPanel className="!p-3">
          <GraphBoundary>
            <Suspense fallback={<p className="text-sm">Dessin de l’arbre…</p>}>
              <Graph tree={tree} lit={lit} selected={selected} onSelect={setSelected} />
            </Suspense>
          </GraphBoundary>
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-2)]">
            {typologies.map((t) => (
              <span key={t} className="flex items-center gap-1.5"><Ring color={typologyMeta(t).color} />{typologyMeta(t).label}</span>
            ))}
            {[...new Set(tree.edges.map((e) => e.type))].map((t) => (
              <span key={t} className="flex items-center gap-1.5">
                <span aria-hidden style={{ color: EDGE_STYLE[t].color }}>{EDGE_STYLE[t].type === "arrow" ? "→" : "—"}</span>
                {EDGE_STYLE[t].label}
              </span>
            ))}
          </p>
          {edit && finder && !tree.demo && tree.skills.length > 1 && (
            <LinkProposalsPanel tree={tree} finder={finder} link={edit.link} reload={reload} />
          )}
        </GlassPanel>
        <GlassPanel className="!p-4" aria-label="Compétence choisie">
          {skill ? (
            <div className="flex flex-col gap-3">
              <h2 className="text-base font-semibold">{skill.title}</h2>
              <p className="flex items-center gap-2 text-sm">
                <Diode color={skill.diode} size={16} />{DIODE_META[skill.diode].label}
              </p>
              <p className="flex items-center gap-2 text-sm"><Ring color={typologyMeta(skill.typology).color} />{typologyMeta(skill.typology).label}</p>
              {skill.unsourced && (
                <p className="text-sm">Plus aucune source : elles ont été supprimées ou écartées. Ta progression est gardée ; importe une source sur ce sujet pour la retrouver.</p>
              )}
              {skill.summary && <p className="text-sm text-[var(--color-text-2)]">{skill.summary}</p>}
              {onOpenCourse && !tree.demo && (
                <button type="button" onClick={() => onOpenCourse(skill.id)} className="self-start rounded-lg px-3 py-1.5 text-sm glass-2">Ouvrir le cours</button>
              )}
              {onOpenProject && !tree.demo && (
                <button type="button" onClick={() => onOpenProject(skill.id)} className="self-start rounded-lg px-3 py-1.5 text-sm glass-2">Ouvrir le projet</button>
              )}
              {path.length > 0 && (
                <div className="flex flex-col">
                  <h3 className="text-xs font-semibold uppercase text-[var(--color-text-2)]">Chemin pour y arriver</h3>
                  <ol aria-label="Chemin de prérequis" className="flex flex-col">
                    {path.map((s, i) => (
                      <li key={s.id} className="flex items-center gap-1 text-sm"><span aria-hidden>{i + 1}.</span>{button(s)}</li>
                    ))}
                  </ol>
                  <p className="text-xs text-[var(--color-text-2)]">Puis celle-ci.</p>
                </div>
              )}
              {relations(tree, skill.id).map((r) => (
                <div key={r.title} className="flex flex-col">
                  <h3 className="text-xs font-semibold uppercase text-[var(--color-text-2)]">{r.title}</h3>
                  {r.skills.map((s) => edit && !tree.demo && LINK_GROUPS.includes(r.title) ? (
                    <div key={s.id} className="flex items-center justify-between gap-2">
                      {button(s)}
                      <button type="button" aria-label={`Retirer le lien avec ${s.title}`} title="Retirer ce lien (un import ne le remettra pas)"
                        onClick={() => void unlink(skill.id, s.id)} className="rounded-lg px-2 py-1 text-sm hover:bg-white/10">×</button>
                    </div>
                  ) : button(s))}
                </div>
              ))}
              {linkError && <p role="alert" className="text-sm">{linkError}</p>}
              {edit && !tree.demo && (
                <SkillLinks key={`links-${skill.id}`} skill={skill} others={tree.skills.filter((s) => s.id !== skill.id)} edges={tree.edges}
                  link={edit.link} onDone={() => { setLinkError(null); void reload(); }} />
              )}
              {edit && !tree.demo && (
                <SkillActions key={skill.id} skill={skill} others={tree.skills.filter((s) => s.id !== skill.id)} retire={edit.retire} merge={edit.merge}
                  onDone={(next) => {
                    setFilter(null);
                    setSelected(next);
                    void reload();
                  }} />
              )}
            </div>
          ) : (
            <p className="text-sm text-[var(--color-text-2)]">Choisis une compétence dans l’arbre ou dans la liste pour voir ses liens.</p>
          )}
        </GlassPanel>
      </div>
      <GlassPanel aria-label="Liste des compétences">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {typologies.map((t) => {
            const shown = tree.skills.filter((s) => s.typology === t && (!lit || lit.has(s.id)));
            return shown.length === 0 ? null : (
              <div key={t} className="flex flex-col gap-1">
                <h2 className="flex items-center gap-2 text-sm font-semibold"><Ring color={typologyMeta(t).color} />{typologyMeta(t).label}</h2>
                {shown.map(button)}
              </div>
            );
          })}
        </div>
      </GlassPanel>
    </div>
  );
}
