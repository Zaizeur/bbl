import { useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import { isReplaceable, type Cause, type Touched } from "./changes";
import type { LessonState } from "./lessons";

const buttonClass = "self-start rounded-lg px-4 py-2 text-sm glass-2 disabled:opacity-50";
const muted = "text-sm text-[var(--color-text-2)]";
const count = (n: number, one: string, many: string) => (n > 1 ? `${n} ${many}` : `1 ${one}`);

const WHY: Record<Cause["kind"], string> = {
  obsolete: "Obsolète", rejected: "Écarté lors d’un arbitrage", contested: "Contesté, à arbitrer dans la boîte de réception", removed: "Sa source a été supprimée ou retirée de la compétence",
};
const Why = ({ cause: { kind, claim, by } }: { cause: Cause }) => (
  <li>
    <span className="font-semibold">{WHY[kind]}{claim ? " : " : "."}</span>{claim}
    {by && <span className="block text-[var(--color-text-2)]">{kind === "contested" ? "Contredit par" : "Remplacé par"} : {by.text} « {by.quote} » {by.source}</span>}
  </li>
);

const FATE = (t: Touched) =>
  t.fate === "replaced" ? <p><span className="font-semibold">Deviendra : </span>{t.next}</p>
  : t.fate === "merged" ? <p className={muted}>Sera retiré : le même changement est déjà dit ailleurs dans le cours.</p>
  : t.fate === "redraw" ? <p className={muted}>Reste masqué : Claude peut en dessiner un autre, voir plus bas.</p>
  : <p className={muted}>Reste masqué : rien ne le remplace pour l’instant.</p>;

/** Ce que les sources ont changé dans un cours : passages touchés, raisons, remplaçants, et ce qui en dépend. */
export function ChangesPanel({ changes, busy, onUpdate, onExtend, onDismiss }: {
  changes: NonNullable<LessonState["changes"]>; busy: boolean; onUpdate(): void; onExtend(): void; onDismiss(): void;
}) {
  const { touched, fresh, redraw, impact, cards } = changes;
  const ready = touched.filter(isReplaceable).length;
  const [open, setOpen] = useState(ready > 0);
  const after = [
    impact.questions > 0 && count(impact.questions, "question du quiz", "questions du quiz"),
    impact.scenes > 0 && count(impact.scenes, "scène de la vidéo", "scènes de la vidéo"),
    impact.steps > 0 && count(impact.steps, "étape du mini-projet", "étapes du mini-projet"),
    cards > 0 && count(cards, "point de tes révisions", "points de tes révisions"),
  ].filter(Boolean);

  return (
    <GlassPanel aria-label="Ce qui a changé" className="flex max-w-4xl flex-col gap-4 !p-4 leading-relaxed">
      <h2 className="text-lg font-semibold">Ce qui a changé depuis ce cours</h2>
      {touched.length > 0 && (
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary className="cursor-pointer text-sm">{count(touched.length, "passage touché", "passages touchés")}{ready > 0 ? `, dont ${ready} à remplacer` : ""}</summary>
          <ul className="mt-3 flex flex-col gap-3 text-sm">
            {touched.map((t, i) => (
              <li key={i} className="flex flex-col gap-2 rounded-lg bg-black/20 p-3">
                <p className={muted}>{t.where}</p>
                <p><s className="opacity-80">{t.text}</s></p>
                <ul className="flex flex-col gap-1">{t.causes.map((c, j) => <Why key={j} cause={c} />)}</ul>
                {FATE(t)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {after.length > 0 && (
        <p className="text-sm">
          Aussi touché, et mis de côté : {after.join(", ")}.
          {impact.steps > 0 ? " Un projet déjà validé reste acquis ; sinon, demandes-en un autre dans l’Atelier." : ""}
        </p>
      )}
      {ready + cards > 0 && (
        <>
          <button type="button" className={buttonClass} disabled={busy} onClick={onUpdate}>{ready > 0 ? "Mettre à jour ces passages" : "Mettre à jour mes révisions"}</button>
          <p className={muted}>Immédiat, sans appel à Claude. Le reste du cours, ton quiz, ta vidéo et ta progression ne bougent pas.{cards > 0 ? " Tes révisions poseront une question sur chaque point remplacé." : ""}</p>
        </>
      )}
      {fresh.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">{count(fresh.length, "point nouveau", "points nouveaux")} dans tes sources, que ce cours n’enseigne pas encore</summary>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {fresh.map((f) => <li key={f.id}>{f.text} <span className="text-[var(--color-text-2)]">{f.source}</span></li>)}
          </ul>
        </details>
      )}
      {fresh.length + redraw.length > 0 && (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonClass} disabled={busy} onClick={onExtend}>{fresh.length > 0 ? "Ajouter ces points au cours" : "Redessiner ce qui est dépassé"}</button>
            <button type="button" className={buttonClass} disabled={busy} onClick={onDismiss}>Ne plus les signaler</button>
          </div>
          <p className={muted}>Claude écrit une partie de plus, avec son schéma et son analogie, puis la relit : deux appels. Le reste du cours ne change pas.</p>
        </>
      )}
    </GlassPanel>
  );
}
