import { useEffect, useState } from "react";
import type { Reviews } from "../review/review";
import { ReviewPanel } from "../review/ReviewPanel";
import { listImports, type InboxRow } from "../classer/classer";
import type { Db } from "../queue/task-queue";
import { loadTree, type TreeSkill } from "../tree/tree-data";
import { Diode, DIODE_META } from "../ui/Diode";
import { GlassPanel } from "../ui/GlassPanel";
import { advise, loadInterests, type Step } from "./advice";

export interface Home {
  /** Compétences obsolètes ou contestées (rouge puis orange). */
  alerts: TreeSkill[];
  imports: InboxRow[];
  steps: Step[];
  /** Au moins une compétence enregistrée. */
  hasSkills: boolean;
}

export async function loadHome(db: Db, now = new Date()): Promise<Home> {
  const [tree, imports, interests] = await Promise.all([loadTree(db, now), listImports(db, 5), loadInterests(db)]);
  // L'arbre de démonstration ne doit jamais produire de fausses alertes.
  const skills = tree.demo ? [] : tree.skills;
  return {
    alerts: [...skills.filter((s) => s.diode === "red"), ...skills.filter((s) => s.diode === "orange")],
    imports,
    steps: advise(tree, interests),
    hasSkills: !tree.demo,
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

const KIND = { update: "Mettre à jour", finish: "Finir", review: "Réviser", start: "Commencer" };
const stepButton = "rounded-lg px-3 py-1 text-sm glass-2";

interface Open {
  onOpenCourse?(skillId: string): void;
  onOpenProject?(skillId: string): void;
}

const NextSteps = ({ steps, hasSkills, onOpenCourse, onOpenProject }: Pick<Home, "steps" | "hasSkills"> & Open) => (
  <GlassPanel aria-label="Prochaines étapes" className="lg:col-span-2">
    <h2 className="mb-3 text-base font-semibold">Prochaines étapes</h2>
    {steps.length === 0 ? (
      <p className="text-sm opacity-70">{hasSkills ? "Rien à proposer pour l’instant : tout ce qui peut s’apprendre est à jour." : "Importe une première source pour recevoir des conseils."}</p>
    ) : (
      <ul className="flex flex-col gap-3">
        {steps.map(({ kind, skill, reason }) => {
          // Quiz réussi : la suite est le projet ; sinon, le cours et son quiz.
          const project = kind === "finish" && skill.quizPassed;
          const open = project ? onOpenProject : onOpenCourse;
          return (
            <li key={`${kind}-${skill.id}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="flex flex-col">
                <span className="flex items-center gap-2 font-semibold"><Diode color={skill.diode} size={16} />{KIND[kind]} : {skill.title}</span>
                <span className="opacity-70">{reason}</span>
              </div>
              {kind !== "review" && open && (
                <button type="button" className={stepButton} aria-label={`${project ? "Ouvrir le projet" : "Ouvrir le cours"} : ${skill.title}`}
                  onClick={() => open(skill.id)}>{project ? "Ouvrir le projet" : "Ouvrir le cours"}</button>
              )}
            </li>
          );
        })}
      </ul>
    )}
  </GlassPanel>
);

/** Accueil : quoi faire ensuite, ce qui demande ton attention, les derniers imports. */
export function HomeView({ load, reviews, ...open }: { load(): Promise<Home>; reviews: Reviews } & Open) {
  const [home, setHome] = useState<Home | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Une relecture qui échoue garde l'écran en place : une révision peut être en cours.
  const refresh = () => void load().then((h) => { setHome(h); setError(null); }, (e: unknown) => setError(String(e)));
  useEffect(refresh, []);
  if (error && !home) return <p role="alert" className="px-2 text-sm">Base locale indisponible : {error}</p>;
  if (!home) return <p className="px-2 text-sm">Chargement…</p>;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <NextSteps steps={home.steps} hasSkills={home.hasSkills} {...open} />
      <Skills title="Alertes" empty="Aucune compétence obsolète ou contestée." skills={home.alerts} />
      <ReviewPanel reviews={reviews} onAnswered={refresh} />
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
