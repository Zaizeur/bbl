import type { ConflictSide } from "@bbl/import";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import { allProofs, type Course, type Passage, type Proof } from "./course";
import { isBlockedExample, usableClaims, type Dossier } from "./dossier";
import { ChangesPanel } from "./ChangesPanel";
import { FigureView } from "./FigureView";
import { isUnsafe, showsAnalogy, type Lessons, type LessonState, type SkillChoice } from "./lessons";

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "date inconnue");
const buttonClass = "self-start rounded-lg px-4 py-2 text-sm glass-2 disabled:opacity-50";

interface Reference {
  quote: string;
  source: string;
}

/** Numérote les preuves dans l'ordre du cours : une affirmation ou un extrait = un numéro. */
function references(course: Course, d: Dossier) {
  const items = new Map(d.items.map((i) => [i.id, i]));
  const claims = new Map(d.claims.map((c) => [c.id, c]));
  const list: Reference[] = [];
  const numbers = new Map<string, number>();
  const add = (key: string, itemId: string, quote: string) => {
    if (numbers.has(key)) return;
    const item = items.get(itemId);
    list.push({ quote, source: item ? [item.title, item.domain, date(item.publishedAt)].filter(Boolean).join(" · ") : "Source retirée" });
    numbers.set(key, list.length);
  };
  const keys = (p: Proof) => [...p.claimIds, ...(p.quote ? [`« ${p.quote.text}`] : [])];
  for (const p of allProofs(course)) {
    if (isUnsafe(p, d)) continue;
    for (const id of p.claimIds) {
      const c = claims.get(id);
      if (c) add(id, c.itemId, c.quote);
    }
    if (p.quote) add(`« ${p.quote.text}`, p.quote.itemId, p.quote.text);
  }
  return { list, of: (p: Proof) => keys(p).flatMap((k) => numbers.get(k) ?? []) };
}

/** Tout ce que le cours prouvait a perdu sa source : ses analogies seules n'apprendraient rien de sûr. */
const isLost = (course: Course, d: Dossier) => {
  const proven = allProofs(course).filter((p) => p.claimIds.length > 0 || p.quote);
  return proven.length > 0 && proven.every((p) => isUnsafe(p, d));
};

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h2 className="text-lg font-semibold">{title}</h2>
    {children}
  </section>
);

const Side = ({ claim }: { claim: ConflictSide }) => (
  <div className="flex flex-col gap-1 rounded-lg bg-black/20 p-3">
    <p className="text-sm font-medium">{claim.text}</p>
    <blockquote className="text-sm opacity-80">« {claim.quote} »</blockquote>
    <p className="text-xs opacity-80">{[claim.title, claim.domain, date(claim.publishedAt)].filter(Boolean).join(" · ")}</p>
  </div>
);

function CourseText({ course, dossier: d, known }: { course: Course; dossier: Dossier; known: string[] }) {
  const refs = references(course, d);
  const toTest = new Set(d.claims.filter((c) => c.status === "to_test").map((c) => c.id));
  const obsolete = d.claims.filter((c) => c.status === "obsolete");

  const links = (p: Proof) => refs.of(p).map((n) => (
    <a key={n} href={`#preuve-${n}`} aria-label={`Source ${n}`} className="ml-1 align-super text-xs text-[var(--color-diode-blue)]">{n}</a>
  ));
  const passage = (p: Passage, i: number) => (
    <div key={i} data-passage={p.text} className="flex flex-col gap-2">
      {p.before && <p className="text-[var(--color-text-2)]"><span className="font-semibold">Avant : </span>{p.before}</p>}
      <p>
        {p.before && <span className="font-semibold">Après : </span>}
        {p.text}
        {links(p)}
        {p.claimIds.some((id) => toTest.has(id)) && <span className="ml-2 rounded-full border border-white/20 px-2 py-0.5 text-xs">À tester</span>}
        {p.doubt && <span className="ml-2 rounded-full border border-amber-300/60 px-2 py-0.5 text-xs">Non confirmé par tes sources</span>}
        {!p.doubt && refs.of(p).length === 0 && <span className="ml-2 rounded-full border border-white/20 px-2 py-0.5 text-xs text-[var(--color-text-2)]">Sans source</span>}
      </p>
      {p.at && p.was !== undefined && (
        <p className="text-xs text-[var(--color-text-2)]">
          Mis à jour le {date(p.at)}.{p.was && <> Avant : <s>{p.was.text}</s></>}
        </p>
      )}
      {p.example && isBlockedExample(p.example, d) && (
        <p className="text-sm italic text-[var(--color-text-2)]">Exemple masqué : il reprend un point maintenant contesté, obsolète ou écarté.</p>
      )}
      {p.example && !isBlockedExample(p.example, d) && <pre className="overflow-x-auto rounded-lg bg-black/30 p-3 font-mono text-sm whitespace-pre-wrap">{p.example}</pre>}
    </div>
  );
  /** Passages encore sûrs, puis une seule ligne pour ceux qui ne le sont plus. */
  const passages = (list: Passage[]) => {
    const safe = list.filter((p) => !isUnsafe(p, d));
    const hidden = list.filter((p) => !p.merged).length - safe.filter((p) => !p.merged).length;
    return (
      <>
        {safe.map(passage)}
        {hidden > 0 && (
          <p className="text-sm italic text-[var(--color-text-2)]">
            {hidden > 1 ? `${hidden} passages masqués : leur source est` : "Passage masqué : sa source est"} maintenant contestée, obsolète, écartée ou supprimée.
          </p>
        )}
      </>
    );
  };

  return (
    <article className="flex max-w-3xl flex-col gap-8 leading-relaxed">
      <Section title="Objectifs">
        <ul className="list-disc pl-5">{course.objectives.map((o) => <li key={o}>{o}</li>)}</ul>
      </Section>
      {course.why.length > 0 && <Section title="Pourquoi c’est utile pour toi">{passages(course.why)}</Section>}
      <Section title="Le concept">
        {course.concept.map((c) => {
          if (c.passages.every((p) => p.merged && isUnsafe(p, d))) return null;
          const body = (
            <>
              {c.analogy && showsAnalogy(c, d) && (
                <aside className="rounded-lg border-l-2 border-[#a5b4fc] bg-white/5 px-4 py-3">
                  <p><span className="font-semibold">Imagine : </span>{c.analogy.text}</p>
                  <p className="mt-1 text-sm text-[var(--color-text-2)]">Où l’image s’arrête : {c.analogy.limit}</p>
                </aside>
              )}
              {c.figure && !isUnsafe(c.figure, d) && <FigureView figure={c.figure} sources={links(c.figure)} />}
              {passages(c.passages)}
            </>
          );
          // Un savoir remplacé n'est plus « déjà su ».
          return known.includes(c.heading) && !c.passages.some((p) => p.at || (isUnsafe(p, d) && !p.merged)) ? (
            <details key={c.heading} data-passage={c.heading}>
              <summary className="cursor-pointer text-sm"><span className="font-semibold">Déjà su</span> d’après ton diagnostic : {c.heading}</summary>
              <div className="mt-4 flex flex-col gap-4">{body}</div>
            </details>
          ) : (
            <div key={c.heading} data-passage={c.heading} className="mb-4 flex flex-col gap-4">
              <h3 className="font-semibold">{c.heading}{c.at && <span className="ml-2 rounded-full border border-white/20 px-2 py-0.5 text-xs font-normal">Ajouté le {date(c.at)}</span>}</h3>
              {body}
            </div>
          );
        })}
      </Section>
      {course.beforeAfter.length > 0 && <Section title="Avant / après">{passages(course.beforeAfter)}</Section>}
      {course.pitfalls.length > 0 && <Section title="Pièges">{passages(course.pitfalls)}</Section>}
      {d.conflicts.length > 0 && (
        <Section title="Débat en cours">
          <p className="text-sm text-[var(--color-text-2)]">Tes sources se contredisent sur ces points : le cours ne tranche pas.</p>
          {d.conflicts.map((c) => (
            <div key={`${c.old.id} ${c.fresh.id}`} className="grid gap-2 md:grid-cols-2"><Side claim={c.old} /><Side claim={c.fresh} /></div>
          ))}
        </Section>
      )}
      {obsolete.length > 0 && (
        <Section title="Ce qui est obsolète">
          <ul className="flex flex-col gap-2">
            {obsolete.map((c) => <li key={c.id}><s className="opacity-70">{c.text}</s>{c.replacedBy && <> Remplacé par : {c.replacedBy}</>}</li>)}
          </ul>
        </Section>
      )}
      {course.essentials.length > 0 && <Section title="L’essentiel">{passages(course.essentials)}</Section>}
      <Section title="Sources">
        <ol className="flex flex-col gap-3 text-sm">
          {refs.list.map((r, i) => (
            <li key={i} id={`preuve-${i + 1}`} className="flex gap-2">
              <span className="text-[var(--color-text-2)]">{i + 1}.</span>
              <span>« {r.quote} »<br /><span className="text-xs text-[var(--color-text-2)]">{r.source}</span></span>
            </li>
          ))}
        </ol>
      </Section>
    </article>
  );
}

export interface LessonViewProps {
  lessons: Lessons;
  skillId: string | null;
  onSelect(skillId: string): void;
  /** Diagnostic de départ, avant le cours. */
  diagnostic?: ReactNode;
  /** Vidéo de la compétence, entre le choix et le cours. */
  video?: ReactNode;
  /** Passage à montrer, choisi dans la recherche. */
  focus?: { anchor: string } | null;
  onFocused?(): void;
}

/** Écran Leçon : choix de la compétence, puis son cours écrit. */
export function LessonView({ lessons, skillId, onSelect, diagnostic, video, focus, onFocused }: LessonViewProps) {
  const [skills, setSkills] = useState<SkillChoice[] | null>(null);
  const [state, setState] = useState<LessonState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const shown = useRef(skillId);
  shown.current = skillId;

  useEffect(() => {
    let live = true;
    const refresh = () =>
      Promise.all([lessons.skills(), skillId ? lessons.load(skillId) : null]).then(([list, next]) => {
        if (!live) return;
        setSkills(list);
        setState(next);
        setError(null);
      }, (e: unknown) => live && setError(`Impossible de lire le cours : ${String(e)}`));
    setState(null);
    void refresh();
    const stop = lessons.subscribe(() => void refresh());
    return () => {
      live = false;
      stop();
    };
  }, [lessons, skillId]);

  useEffect(() => {
    if (!focus || !state?.course || state.dossier.skill.id !== skillId) return;
    const found = [...document.querySelectorAll<HTMLElement>("[data-passage]")].find((e) => e.dataset.passage === focus.anchor);
    if (found) {
      // Une partie « déjà su » est repliée.
      const folded = found.closest("details");
      if (folded) folded.open = true;
      found.tabIndex = -1;
      found.scrollIntoView?.({ block: "center" });
      found.focus({ preventScroll: true });
    }
    onFocused?.();
  }, [focus, state]);

  const [updating, setUpdating] = useState(false);
  const amend = async (id: string, action: "update" | "extend" | "dismiss") => {
    setUpdating(true);
    try {
      await lessons[action](id);
      const next = await lessons.load(id);
      if (shown.current === id) setState(next);
    } catch (e) {
      if (shown.current === id) setState((s) => s && { ...s, notice: `Impossible de mettre à jour le cours : ${String(e)}` });
    } finally {
      setUpdating(false);
    }
  };
  const request = async (id: string) => {
    setState((s) => s && { ...s, pending: true, notice: null });
    try {
      await lessons.request(id);
      const next = await lessons.load(id);
      // Une autre compétence a pu être choisie entre-temps.
      if (shown.current === id) setState(next);
    } catch (e) {
      if (shown.current === id) setState((s) => s && { ...s, pending: false, notice: `Impossible de lancer le cours : ${String(e)}` });
    }
  };

  if (error) return <p role="alert" className="px-2 text-sm">{error}</p>;
  if (!skills) return <p className="px-2 text-sm">Chargement…</p>;
  if (skills.length === 0) return <GlassPanel><p className="text-sm">Aucune compétence pour l’instant : importe d’abord un contenu dans la boîte de réception (Alt+5).</p></GlassPanel>;

  return (
    <div className="flex flex-col gap-4">
      <GlassPanel className="flex flex-col gap-3 !p-4">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Compétence
          <select value={skillId ?? ""} onChange={(e) => onSelect(e.target.value)} className="rounded-lg bg-[var(--color-bg-1)] p-2 text-sm">
            <option value="" disabled>Choisir…</option>
            {skills.map((s) => <option key={s.id} value={s.id}>{s.title}{s.hasCourse ? " (cours prêt)" : ""}</option>)}
          </select>
        </label>
        {skillId && state && (
          <>
            {state.pending && <p role="status" className="text-sm">{state.course ? "Mise à jour du cours en préparation" : "Cours en préparation"} : tu peux continuer à utiliser l’app.</p>}
            {state.notice && <p role="alert" className="text-sm">{state.notice}</p>}
            {state.stale && <p role="status" className="text-sm">Ce cours vient d’une compétence fusionnée : il ne couvre pas tout ce que celle-ci contient.</p>}
            {state.course && <p className="text-xs text-[var(--color-text-2)]">Cours écrit par une IA à partir de tes sources. Les numéros renvoient aux extraits d’origine.</p>}
            {state.course && !state.course.reviewed && <p className="text-xs text-[var(--color-text-2)]">Ce cours n’a pas été relu par le Vérificateur pédagogique.</p>}
            {usableClaims(state.dossier).length === 0
              ? <p className="text-sm">Aucune affirmation sûre à enseigner ici : arbitre les points contestés ou importe une autre source.</p>
              : (
                <button type="button" disabled={state.pending} onClick={() => void request(skillId)} className={buttonClass}>
                  {!state.course ? "Générer le cours" : state.stale ? "Mettre à jour le cours" : "Réécrire le cours"}
                </button>
              )}
            {state.course && !state.stale && <p className="text-xs text-[var(--color-text-2)]">Réécrire repart de zéro : le quiz et la vidéo seront à refaire. Ta progression et tes révisions restent.</p>}
          </>
        )}
      </GlassPanel>
      {skillId && state?.course && state.changes && !state.stale && (
        <ChangesPanel key={`ChangesPanel-${skillId}`} changes={state.changes} busy={updating || state.pending}
          onUpdate={() => void amend(skillId, "update")} onExtend={() => void amend(skillId, "extend")} onDismiss={() => void amend(skillId, "dismiss")} />
      )}
      {state?.course && diagnostic}
      {state?.course && video}
      {state?.course && (
        <GlassPanel aria-label="Cours">
          {isLost(state.course, state.dossier)
            ? <p className="text-sm">Plus aucune source ne prouve ce cours : elles ont été supprimées, écartées ou contestées. Il est masqué.</p>
            : <CourseText course={state.course} dossier={state.dossier} known={state.known} />}
        </GlassPanel>
      )}
    </div>
  );
}
