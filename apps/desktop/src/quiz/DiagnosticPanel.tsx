import { useEffect, useRef, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import { UNKNOWN } from "./diagnostic";
import { displayOrder, type Answers, type Question } from "./quiz";
import { Asked } from "./QuizPanel";
import type { Quizzes, QuizState } from "./quizzes";

const buttonClass = "self-start rounded-lg px-4 py-2 text-sm glass-2 disabled:opacity-50";
const muted = "text-sm text-[var(--color-text-2)]";

/** Quelques questions avant de lire, pour ne pas réapprendre ce qu'on sait. Aucune correction : le cours la donne. */
export function DiagnosticPanel({ quizzes, skillId }: { quizzes: Quizzes; skillId: string }) {
  const [state, setState] = useState<QuizState | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);

  const refresh = async () => {
    try {
      const next = await quizzes.load(skillId);
      if (live.current) setState(next);
    } catch (e) {
      if (live.current) setError(`Impossible de lire le diagnostic : ${String(e)}`);
    }
  };
  // Monté avec key={skillId} : un changement de compétence repart de zéro.
  useEffect(() => {
    live.current = true;
    void refresh();
    const stop = quizzes.subscribe(() => void refresh());
    return () => {
      live.current = false;
      stop();
    };
  }, [quizzes]);

  const act = async (what: string, action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
      await refresh();
    } catch (e) {
      if (live.current) setError(`${what} : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  if (!state) return error && <p role="alert" className="px-2 text-sm">{error}</p>;
  const { diagnosed, diagnostic: questions, quizId } = state;
  // Sans questions préparées (ou plus assez de sûres), elles sont à demander ; sinon rien à proposer.
  const toPrepare = state.canDiagnose && (quizId === null || state.expired);
  if (!diagnosed && !toPrepare && questions.length === 0) return null;
  // Une remise en ordre a toujours une réponse : l’ordre affiché.
  const given: Answers = Object.fromEntries(questions.flatMap((q) => {
    const a = answers[q.id] ?? (q.kind === "order" ? displayOrder(q) : undefined);
    return a === undefined ? [] : [[q.id, a]];
  }));
  const left = questions.length - Object.keys(given).length;
  const answer = (q: Question, a: Answers[string]) => setAnswers((all) => ({ ...all, [q.id]: a }));

  return (
    <GlassPanel aria-label="Diagnostic" className="flex max-w-4xl flex-col gap-4 leading-relaxed">
      <h2 className="text-lg font-semibold">Ton niveau de départ</h2>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {diagnosed ? (
        <p role="status" className="text-sm">
          {diagnosed.correct} sur {diagnosed.total} au diagnostic.{" "}
          {diagnosed.known.length > 0 ? `Déjà su, replié dans le cours : ${diagnosed.known.join(" · ")}.` : "Lis tout le cours."}
          {" "}Seuls le quiz et le projet rendent la compétence acquise.
        </p>
      ) : questions.length === 0 ? (
        <>
          <p className={muted}>Tu connais peut-être déjà une partie de ce cours. Quelques questions suffisent à le savoir ; Claude les prépare avec celles du quiz, en un seul appel.</p>
          {state.pending
            ? <p role="status" className="text-sm">Questions en préparation.</p>
            : <button type="button" className={buttonClass} onClick={() => void act("Impossible de préparer les questions", () => quizzes.request(skillId))}>Préparer les questions</button>}
          {state.notice && <p role="alert" className="text-sm">{state.notice}</p>}
        </>
      ) : !open ? (
        <>
          <p className={muted}>{questions.length} questions pour ne pas relire ce que tu sais déjà. Sans note : « Je ne sais pas » est une bonne réponse.</p>
          <button type="button" className={buttonClass} onClick={() => setOpen(true)}>Me situer</button>
        </>
      ) : (
        <>
          <ol className="flex list-none flex-col gap-8">
            {questions.map((q, i) => (
              <li key={q.id} className="flex flex-col gap-2">
                <p className={muted}>Question {i + 1} sur {questions.length}</p>
                <Asked q={q} answer={answers[q.id]} onAnswer={(a) => answer(q, a)} />
                <label className="flex cursor-pointer gap-3 text-sm">
                  <input type="checkbox" checked={answers[q.id] === UNKNOWN} onChange={(e) => setAnswers(({ [q.id]: _, ...all }) => (e.target.checked ? { ...all, [q.id]: UNKNOWN } : all))} />
                  Je ne sais pas
                </label>
              </li>
            ))}
          </ol>
          {left > 0 && <p className={muted}>{left} question{left > 1 ? "s" : ""} sans réponse.</p>}
          <button type="button" disabled={left > 0} className={buttonClass} onClick={() => void act("Impossible d’enregistrer le diagnostic", () => quizzes.diagnose(skillId, quizId!, given))}>
            Valider mon diagnostic
          </button>
        </>
      )}
    </GlassPanel>
  );
}
