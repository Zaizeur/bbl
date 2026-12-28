import { useEffect, useState } from "react";
import { displayOrder, isCorrect, type Answer } from "../quiz/quiz";
import { Asked, Corrected } from "../quiz/QuizPanel";
import type { Grade } from "../mastery/schedule";
import { GlassPanel } from "../ui/GlassPanel";
import type { DueQuestion, Regrade, Review, Reviews } from "./review";

const buttonClass = "self-start rounded-lg px-4 py-2 text-sm glass-2 disabled:opacity-50";
const muted = "text-sm text-[var(--color-text-2)]";
const plural = (n: number) => (n > 1 ? "s" : "");

interface Session {
  questions: DueQuestion[];
  at: number;
  answer: Answer | undefined;
  corrected: boolean;
  right: number;
  /** Présent après une bonne réponse choisie ou ordonnée : la dire difficile ou facile. */
  regrade?: Regrade;
}

/** Questions dues par compétence, la plus en retard d'abord. */
function perSkill(due: DueQuestion[]) {
  const skills = new Map<string, { title: string; count: number }>();
  for (const d of due) skills.set(d.skillId, { title: d.skillTitle, count: (skills.get(d.skillId)?.count ?? 0) + 1 });
  return [...skills];
}

/** Panneau « Révisions dues » : ce qui est à revoir, puis les questions une par une. */
export function ReviewPanel({ reviews, onAnswered }: { reviews: Reviews; onAnswered?(): void }) {
  const [review, setReview] = useState<Review | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Pendant l'enregistrement, la réponse affichée doit rester celle qui est notée.
  const [saving, setSaving] = useState(false);

  const refresh = () => reviews.load().then(setReview, (e: unknown) => setError(`Impossible de lire les révisions : ${String(e)}`));
  useEffect(() => void refresh(), [reviews]);

  const current = session?.questions[session.at];
  // Une remise en ordre a toujours une réponse : l’ordre affiché.
  const given = current && (session.answer ?? (current.question.kind === "order" ? displayOrder(current.question) : undefined));

  const short = current?.question.kind === "short";
  // Une réponse écrite s'affiche à côté de la réponse attendue avant d'être notée par la personne.
  const reveal = () => setSession((s) => s && { ...s, corrected: true });
  const selfGrade = async (grade: Grade) => {
    if (!current || given === undefined) return;
    setError(null);
    setSaving(true);
    try {
      await reviews.answer(current.cardId, current.question, given, grade);
      onAnswered?.();
      setSession((s) => s && s.questions === session.questions && s.at === session.at ? { ...s, at: s.at + 1, answer: undefined, corrected: false, right: s.right + Number(grade !== "again") } : s);
      if (session.at + 1 === session.questions.length) void refresh();
    } catch (e) {
      setError(`Réponse non enregistrée : ${String(e)}`);
    } finally {
      setSaving(false);
    }
  };
  const submit = async () => {
    if (!current || given === undefined) return;
    setError(null);
    setSaving(true);
    try {
      const regrade = await reviews.answer(current.cardId, current.question, given);
      onAnswered?.();
      const ok = isCorrect(current.question, given);
      // La révision a pu être arrêtée et relancée entre-temps.
      setSession((s) => s && !s.corrected && s.questions === session.questions && s.at === session.at ? { ...s, answer: given, corrected: true, right: s.right + Number(ok), regrade } : s);
    } catch (e) {
      setError(`Réponse non enregistrée : ${String(e)}`);
    } finally {
      setSaving(false);
    }
  };
  const next = () => {
    setSession((s) => s && { ...s, at: s.at + 1, answer: undefined, corrected: false, regrade: undefined });
    if (session && session.at + 1 === session.questions.length) void refresh();
  };
  const nextAs = async (grade: "hard" | "easy") => {
    if (!session?.regrade) return;
    setError(null);
    setSaving(true);
    try {
      await session.regrade(grade);
      // La révision a pu être arrêtée et relancée entre-temps.
      setSession((s) => s && s.questions === session.questions && s.at === session.at ? { ...s, at: s.at + 1, answer: undefined, corrected: false, regrade: undefined } : s);
      if (session.at + 1 === session.questions.length) void refresh();
    } catch (e) {
      setError(`Note non enregistrée : ${String(e)}`);
    } finally {
      setSaving(false);
    }
  };
  const close = () => {
    setSession(null);
    void refresh();
  };

  return (
    <GlassPanel aria-label="Révisions dues" className={`flex flex-col gap-3 leading-relaxed ${session ? "lg:col-span-2" : ""}`}>
      <h2 className="text-base font-semibold">Révisions dues</h2>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {!session && review && (
        <>
          {review.due.length === 0 ? <p className="text-sm opacity-70">Rien à réviser pour l’instant.</p> : (
            <>
              <ul className="flex flex-col gap-1 text-sm">
                {perSkill(review.due).map(([id, s]) => <li key={id}>{s.title} <span className="opacity-70">· {s.count} question{plural(s.count)}</span></li>)}
              </ul>
              <button type="button" className={buttonClass} onClick={() => {
                setError(null);
                setSession({ questions: [...review.due], at: 0, answer: undefined, corrected: false, right: 0 });
              }}>Réviser ({review.due.length})</button>
            </>
          )}
          {review.skipped > 0 && (
            <p className={muted}>{review.skipped} question{plural(review.skipped)} mise{plural(review.skipped)} de côté : les sources ont changé. Mets à jour le cours concerné : si un point a été remplacé, une nouvelle question suivra.</p>
          )}
        </>
      )}
      {session && current && (
        <>
          <p className={muted}>Question {session.at + 1} sur {session.questions.length} · {current.skillTitle}</p>
          {session.corrected
            ? <Corrected key={current.cardId} q={current.question} answer={session.answer} sources={current.sources} />
            : <fieldset disabled={saving}><Asked key={current.cardId} q={current.question} answer={session.answer} onAnswer={(answer) => setSession({ ...session, answer })} /></fieldset>}
          {session.corrected && (short || session.regrade) && (
            <p className={muted}>Plus c’était facile, plus la question reviendra tard.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {short && session.corrected ? (
              <>
                <button type="button" className={buttonClass} disabled={saving} onClick={() => void selfGrade("good")}>J’avais juste</button>
                <button type="button" className={buttonClass} disabled={saving} onClick={() => void selfGrade("hard")}>Juste, avec peine</button>
                <button type="button" className={buttonClass} disabled={saving} onClick={() => void selfGrade("easy")}>Juste et facile</button>
                <button type="button" className={buttonClass} disabled={saving} onClick={() => void selfGrade("again")}>J’avais faux</button>
              </>
            ) : short ? (
              <button type="button" className={buttonClass} disabled={typeof given !== "string" || !given.trim()} onClick={reveal}>Voir la réponse attendue</button>
            ) : session.corrected
              ? (
                <>
                  <button type="button" className={buttonClass} disabled={saving} onClick={next}>{session.at + 1 < session.questions.length ? "Question suivante" : "Voir le bilan"}</button>
                  {session.regrade && (
                    <>
                      <button type="button" className={buttonClass} disabled={saving} onClick={() => void nextAs("hard")}>C’était difficile</button>
                      <button type="button" className={buttonClass} disabled={saving} onClick={() => void nextAs("easy")}>C’était facile</button>
                    </>
                  )}
                </>
              )
              : <button type="button" className={buttonClass} disabled={saving || given === undefined} onClick={() => void submit()}>Valider</button>}
            <button type="button" className={buttonClass} onClick={close}>Arrêter</button>
          </div>
        </>
      )}
      {session && !current && (
        <>
          <p role="status" className="text-sm">Révision terminée : {session.right} sur {session.questions.length} juste{plural(session.right)}. Les questions ratées reviendront plus tôt.</p>
          <button type="button" className={buttonClass} onClick={close}>Fermer</button>
        </>
      )}
    </GlassPanel>
  );
}
