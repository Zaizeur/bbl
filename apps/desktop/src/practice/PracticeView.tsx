import { useEffect, useRef, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import { describeCheck, type CheckResult } from "./checks";
import { verdict } from "./compare";
import type { Comparison, Practices, PracticeState, Run } from "./practices";
import { workPaths, type Project } from "./project";
import { runMeasure, type Bench } from "./bench";
import { BENCHES } from "./testbed";

const buttonClass = "self-start rounded-lg px-4 py-2 text-sm glass-2 disabled:opacity-50";
const muted = "text-sm text-[var(--color-text-2)]";
const percent = (n: number) => `${Math.round(n * 100)} %`;

/** Ce que BBL vérifiera, puis le résultat. */
function Checks({ testbed, step, results }: { testbed: Project["testbed"]; step: Project["steps"][number]; results: CheckResult[] | undefined }) {
  const announced = [...(step.measure && testbed ? [runMeasure(BENCHES[testbed], step.measure, {}).label] : []), ...step.checks.map(describeCheck)];
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="font-semibold">Ce que BBL vérifie</p>
      <ul className="flex flex-col gap-1">
        {results
          ? results.map((r, i) => (
            <li key={i}>
              <span className="font-semibold">{r.ok ? "✓ Réussi : " : "✗ À faire : "}</span>{r.label}
              {r.problem && <p className="pl-4 text-[var(--color-text-2)]">{r.problem}</p>}
            </li>
          ))
          : announced.map((label, i) => <li key={i} className="text-[var(--color-text-2)]">○ {label}</li>)}
      </ul>
    </div>
  );
}

function Steps({ project, results }: { project: Project; results: CheckResult[][] | null }) {
  return (
    <ol className="flex flex-col gap-6">
      {project.steps.map((s, i) => (
        <li key={i} className="flex flex-col gap-3">
          <h3 className="font-semibold">Étape {i + 1}. {s.title}</h3>
          <p className="whitespace-pre-wrap">{s.instruction}</p>
          {s.command && <pre className="overflow-x-auto rounded-lg bg-black/30 p-3 font-mono text-sm whitespace-pre-wrap">{s.command}</pre>}
          <p><span className="font-semibold">Pourquoi : </span>{s.why}</p>
          <p className="rounded-lg border-l-2 border-[#a5b4fc] bg-white/5 px-4 py-3"><span className="font-semibold">Imagine : </span>{s.image}</p>
          {s.hints.map((h, n) => (
            <details key={n} className="text-sm"><summary className="cursor-pointer">Indice {n + 1}</summary><p className="mt-1">{h}</p></details>
          ))}
          <Checks testbed={project.testbed} step={s} results={results?.[i]} />
        </li>
      ))}
    </ol>
  );
}

function ReviewText({ project, run, done }: { project: Project; run: Run; done: PracticeState["done"] }) {
  return (
    <GlassPanel aria-label="Relecture" className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{run.passed ? "Projet validé" : "Projet à reprendre"} : {run.score.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} sur 5</h2>
      <p>{run.review.summary}</p>
      <ul className="flex flex-col gap-3">
        {run.review.criteria.map((c, i) => (
          <li key={i} className="flex flex-col gap-1 rounded-lg bg-black/20 p-3 text-sm">
            <p className="font-semibold">{project.criteria[i]?.title} : {c.score} sur 5</p>
            {c.quote && <blockquote className="opacity-80">« {c.quote} »</blockquote>}
            <p>{c.comment}</p>
            {c.advice && <p><span className="font-semibold">À faire : </span>{c.advice}</p>}
          </li>
        ))}
      </ul>
      <p><span className="font-semibold">Pour aller plus loin : </span>{run.review.next}</p>
      <p className={muted}>{run.passed
        ? !done.project ? "Ce projet vient d’une compétence fusionnée : il en faut un autre pour valider celle-ci."
          : done.quiz ? "Ton quiz est déjà réussi : la compétence est acquise." : "Il reste à réussir le quiz, sous le cours, pour acquérir la compétence."
        : "Il faut 4 sur 5 en moyenne et aucun critère sous 3. Corrige tes fichiers, puis demande une autre relecture."}</p>
      {run.passed && (
        <details className="text-sm">
          <summary className="cursor-pointer">Voir un exemple de solution</summary>
          {project.reference.map((f) => (
            <div key={f.path} className="mt-3"><p className="font-semibold">{f.path}</p><pre className="overflow-x-auto rounded-lg bg-black/30 p-3 font-mono whitespace-pre-wrap">{f.content}</pre></div>
          ))}
        </details>
      )}
    </GlassPanel>
  );
}

function Comparisons({ bench, rows, projectId, skillId, toTry, onSelect }: {
  bench: Bench; rows: Comparison[]; projectId: string | null; skillId: string; toTry: PracticeState["toTry"]; onSelect(skillId: string): void;
}) {
  const cost = (before: number | null, after: number | null) => (before === null || after === null ? "non noté" : `${before} → ${after}`);
  const mine = rows.find((r) => r.projectId === projectId) ?? rows.find((r) => r.skillId === skillId);
  // Une seule mesure par voisine, la plus récente.
  const others = mine ? rows.filter((r, i) => r.near && r.skillId !== skillId && rows.findIndex((x) => x.skillId === r.skillId) === i) : [];
  return (
    <GlassPanel aria-label="Comparer" className="flex flex-col gap-3 overflow-x-auto">
      <h2 className="text-lg font-semibold">Comparer sur les mêmes {bench.items}</h2>
      <table className="text-left text-sm">
        <thead><tr>{["Compétence", "Projet", "Score avant → après", "Tokens", "Secondes"].map((h) => <th key={h} scope="col" className="p-2">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map(({ projectId: id, skillId: other, skill, title, near, metrics: { before, after } }) => (
            <tr key={id} className="border-t border-white/10">
              <td className="p-2">{skill}{id === projectId ? " (ce projet)" : other === skillId ? " (autre projet)" : near ? " (voisine)" : ""}</td>
              <td className="p-2">{title}</td>
              <td className="p-2">{percent(before.score)} → {percent(after.score)}</td>
              <td className="p-2">{cost(before.tokens, after.tokens)}</td>
              <td className="p-2">{cost(before.seconds, after.seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={muted}>{bench.size} {bench.items}, un seul essai : un écart de quelques points peut venir du hasard. La comparaison ne vaut qu’avec le même assistant et le même modèle.</p>
      {others.map((o) => (
        <section key={o.skillId} className="flex flex-col gap-2 border-t border-white/10 pt-3 text-sm">
          <h3 className="font-semibold">{mine!.skill} ou {o.skill} ?</h3>
          <ul className="list-disc pl-5">{verdict(mine!, o, bench).map((line) => <li key={line}>{line}</li>)}</ul>
          <div className="grid gap-3 sm:grid-cols-2">
            {[mine!, o].map((r) => r.usage && (
              <div key={r.skillId} className="flex flex-col gap-1 rounded-lg bg-black/20 p-3">
                <p className="font-semibold">{r.skill}, d’après ton cours</p>
                {r.usage.why.length > 0 && <><p className="font-semibold">Pourquoi s’en servir</p>{r.usage.why.map((t) => <p key={t}>{t}</p>)}</>}
                {r.usage.pitfalls.length > 0 && <><p className="font-semibold">Pièges</p>{r.usage.pitfalls.map((t) => <p key={t}>{t}</p>)}</>}
              </div>
            ))}
          </div>
        </section>
      ))}
      {toTry.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-white/10 pt-3 text-sm">
          <p>Essaie une voisine sur les mêmes {bench.items} pour les comparer.</p>
          {toTry.map((n) => <button key={n.skillId} type="button" className={buttonClass} onClick={() => onSelect(n.skillId)}>Essayer « {n.title} »{n.otherBench ? " (demande un autre projet)" : ""}</button>)}
          <p className={muted}>Le bouton ouvre son atelier : rien n’est envoyé à Claude tant que tu ne demandes pas de projet. Un projet déjà créé est repris ; un nouveau n’utilise ces {bench.items} que si la compétence peut changer {bench.work}.</p>
        </div>
      )}
    </GlassPanel>
  );
}

export interface PracticeViewProps {
  practices: Practices;
  skillId: string | null;
  onSelect(skillId: string): void;
}

/** Écran Atelier : choix de la compétence, puis son projet guidé. */
export function PracticeView({ practices, skillId, onSelect }: PracticeViewProps) {
  const [skills, setSkills] = useState<Awaited<ReturnType<Practices["skills"]>> | null>(null);
  const [state, setState] = useState<PracticeState | null>(null);
  const [results, setResults] = useState<{ projectId: string | null; steps: CheckResult[][] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const shown = useRef(skillId);
  shown.current = skillId;

  const refresh = async () => {
    try {
      const [list, next] = await Promise.all([practices.skills(), skillId ? practices.load(skillId) : null]);
      if (shown.current !== skillId) return;
      setSkills(list);
      setState(next);
    } catch (e) {
      if (shown.current === skillId) setError(`Impossible de lire le projet : ${String(e)}`);
    }
  };
  useEffect(() => {
    setState(null);
    setResults(null);
    setError(null);
    void refresh();
    return practices.subscribe(() => void refresh());
  }, [practices, skillId]);

  const act = async (action: () => Promise<unknown>) => {
    setError(null);
    setWorking(true);
    try {
      await action();
      await refresh();
    } catch (e) {
      if (shown.current === skillId) setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
    }
  };

  if (!skills) return <p role={error ? "alert" : undefined} className="px-2 text-sm">{error ?? "Chargement…"}</p>;
  if (skills.length === 0) return <GlassPanel><p className="text-sm">Aucune compétence pour l’instant : importe d’abord un contenu dans la boîte de réception (Alt+5).</p></GlassPanel>;

  const project = state?.project ?? null;
  const steps = results && results.projectId === state?.projectId ? results.steps : null;
  const allOk = steps !== null && steps.flat().every((r) => r.ok);
  const verify = async () => {
    const found = await practices.verify(skillId!);
    if (shown.current === skillId) setResults({ projectId: state!.projectId, steps: found });
  };

  return (
    <div className="flex flex-col gap-4">
      <GlassPanel className="flex flex-col gap-3 !p-4">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Compétence
          <select value={skillId ?? ""} onChange={(e) => onSelect(e.target.value)} className="rounded-lg bg-[var(--color-bg-1)] p-2 text-sm">
            <option value="" disabled>Choisir…</option>
            {skills.map((s) => <option key={s.id} value={s.id}>{s.title}{s.hasProject ? " (projet prêt)" : ""}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-sm">{error}</p>}
        {state?.pending && <p role="status" className="text-sm">{state.pending === "project" ? "Projet en préparation" : "Relecture en cours"} : tu peux continuer à utiliser l’app.</p>}
        {state?.notice && <p role="alert" className="text-sm">{state.notice}</p>}
        {state?.expired && <p role="status" className="text-sm">Ce projet ne peut plus valider la compétence : une de ses sources n’est plus sûre, ou la compétence a changé. Demande un autre projet.</p>}
        {state && !state.teachable && <p className="text-sm">Aucune affirmation sûre ici : arbitre les points contestés ou importe une autre source.</p>}
        {state?.teachable && (
          <button type="button" className={buttonClass} disabled={working || state.pending !== null} onClick={() => void act(() => practices.request(skillId!))}>
            {project ? "Proposer un autre projet" : "Créer un projet"}
          </button>
        )}
      </GlassPanel>
      {project && state && (
        <GlassPanel aria-label="Projet" className="flex max-w-3xl flex-col gap-6 leading-relaxed">
          <div className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{project.title}</h2>
            <p>{project.objective}</p>
            <p>{project.scenario}</p>
            <p className={muted}>Environ {project.minutes} minutes. Projet écrit par une IA à partir de tes sources.</p>
          </div>
          <div className="flex flex-col gap-2">
            {state.folder
              ? <p className="text-sm">Dossier : <code className="font-mono">{state.folder}</code></p>
              : <p className="text-sm">BBL crée un nouveau dossier à l’endroit que tu choisis, avec les fichiers de départ.</p>}
            <button type="button" className={buttonClass} disabled={working}
              onClick={() => void act(() => (state.folder ? practices.openFolder(skillId!) : practices.createFolder(skillId!)))}>
              {state.folder ? "Ouvrir le dossier" : "Choisir l’emplacement du dossier"}
            </button>
            <p className={muted}>BBL lit tes fichiers mais n’exécute jamais rien. Ce que tu lances toi-même s’exécute avec tes droits : relis une commande avant de la taper.</p>
            {project.testbed && <p className={muted}>Le fichier regles.md arrive dans le dossier une fois ton « avant » enregistré, puis « Vérifier » : la première mesure reste honnête.</p>}
          </div>
          <Steps project={project} results={steps} />
          <div className="flex flex-col gap-2">
            <h3 className="font-semibold">Ce que la relecture regarde</h3>
            <ul className="list-disc pl-5 text-sm">{project.criteria.map((c) => <li key={c.title}><span className="font-semibold">{c.title} : </span>{c.good}</li>)}</ul>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonClass} disabled={working || !state.folder} onClick={() => void act(verify)}>Vérifier</button>
              <button type="button" className={buttonClass} disabled={working || !allOk || state.expired || state.pending !== null}
                onClick={() => void act(() => practices.requestReview(skillId!))}>Demander la relecture</button>
            </div>
            {steps && <p role="status" className="text-sm">{allOk ? "Toutes les vérifications passent." : `${steps.flat().filter((r) => r.ok).length} vérifications réussies sur ${steps.flat().length}.`}</p>}
            <p className={muted}>La relecture envoie à Claude, avec ton abonnement, ceux de ces fichiers qui existent : {workPaths(project).join(", ")}. N’y mets ni mot de passe ni clé.</p>
          </div>
        </GlassPanel>
      )}
      {project && state?.run && <ReviewText project={project} run={state.run} done={state.done} />}
      {project?.testbed && state && state.comparisons.length > 0 && <Comparisons bench={BENCHES[project.testbed]} rows={state.comparisons} projectId={state.projectId} skillId={skillId!} toTry={state.toTry} onSelect={onSelect} />}
    </div>
  );
}
