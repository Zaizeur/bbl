import { useEffect, useState } from "react";
import { listImports, type InboxRow } from "../classer/classer";
import type { Db } from "../queue/task-queue";
import { loadTree, type TreeSkill } from "../tree/tree-data";
import { Diode, DIODE_META } from "../ui/Diode";
import { GlassPanel } from "../ui/GlassPanel";

export interface Home {
  /** Compétences à réviser (diode jaune). */
  due: TreeSkill[];
  /** Compétences obsolètes ou contestées (rouge puis orange). */
  alerts: TreeSkill[];
  imports: InboxRow[];
}

export async function loadHome(db: Db, now = new Date()): Promise<Home> {
  const [tree, imports] = await Promise.all([loadTree(db, now), listImports(db, 5)]);
  // L'arbre de démonstration ne doit jamais produire de fausses alertes.
  const skills = tree.demo ? [] : tree.skills;
  return {
    due: skills.filter((s) => s.diode === "yellow"),
    alerts: [...skills.filter((s) => s.diode === "red"), ...skills.filter((s) => s.diode === "orange")],
    imports,
  };
}

const Skills = ({ title, empty, skills }: { title: string; empty: string; skills: TreeSkill[] }) => (
  <GlassPanel aria-label={title}>
    <h2 className="mb-3 text-base font-semibold">{title}</h2>
    {skills.length === 0 ? <p className="text-sm opacity-70">{empty}</p> : (
      <ul className="flex flex-col gap-2">
        {skills.map((s) => (
          <li key={s.id} className="flex items-center gap-2 text-sm">
            <Diode color={s.diode} size={16} />{s.title}<span className="opacity-70">· {DIODE_META[s.diode].label}</span>
          </li>
        ))}
      </ul>
    )}
  </GlassPanel>
);

/** Accueil : ce qui demande ton attention, puis les derniers imports. */
export function HomeView({ load }: { load(): Promise<Home> }) {
  const [home, setHome] = useState<Home | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load().then(setHome, (e: unknown) => setError(String(e)));
  }, []);
  if (error) return <p role="alert" className="px-2 text-sm">Base locale indisponible : {error}</p>;
  if (!home) return <p className="px-2 text-sm">Chargement…</p>;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Skills title="Alertes" empty="Aucune compétence obsolète ou contestée." skills={home.alerts} />
      <Skills title="Révisions dues" empty="Rien à réviser pour l’instant." skills={home.due} />
      <GlassPanel aria-label="Derniers imports" className="lg:col-span-2">
        <h2 className="mb-3 text-base font-semibold">Derniers imports</h2>
        {home.imports.length === 0 ? <p className="text-sm opacity-70">Aucun import : commence par la boîte de réception (Alt+5).</p> : (
          <ul className="flex flex-col gap-2">
            {home.imports.map((r) => (
              <li key={r.id} className="text-sm">{r.title}{r.skill && <span className="opacity-70"> · {r.skill}</span>}</li>
            ))}
          </ul>
        )}
      </GlassPanel>
    </div>
  );
}
