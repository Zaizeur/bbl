import { useEffect, useRef, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import type { Grade } from "./grade";
import { displayOrder, isCorrect, PASS_SCORE, type Answer, type Answers, type Question } from "./quiz";
import type { Contest, Quizzes, QuizState, Reasons } from "./quizzes";

const buttonClass = "self-start rounded-lg px-4 py-2 text-sm glass-2 disabled:opacity-50";
const muted = "text-sm text-[var(--color-text-2)]";
const percent = (n: number) => `${Math.round(n * 100)} %`;

const Statement = ({ q }: { q: Question }) => (
  <>
    <p className="font-medium">{q.question}</p>
    {q.material && <pre className="overflow-x-auto rounded-lg bg-black/30 p-3 font-mono text-sm whitespace-pre-wrap">{q.material}</pre>}
  </>
);

function Ordering({ q, answer, onAnswer }: { q: Extract<Question, { kind: "order" }>; answer: number[]; onAnswer(a: number[]): void }) {
  const move = (from: number, to: number) => {
    const next = [...answer];
    [next[from], next[to]] = [next[to]!, next[from]!];
    onAnswer(next);
  };
  return (
    <ol className="flex flex-col gap-2">
      {answer.map((step, i) => (
        <li key={step} className="flex items-center gap-2 rounded-lg bg-black/20 p-2 text-sm">
          <span className="flex-1">{i + 1}. {q.steps[step]!.text}</span>
          <button type="button" className="glass-2 rounded px-2 py-1 disabled:opacity-40" disabled={i === 0} aria-label={`Monter : ${q.steps[step]!.text}`} onClick={() => move(i, i - 1)}>↑</button>
          <button type="button" className="glass-2 rounded px-2 py-1 disabled:opacity-40" disabled={i === answer.length - 1} aria-label={`Descendre : ${q.steps[step]!.text}`} onClick={() => move(i, i + 1)}>↓</button>
        </li>
      ))}
    </ol>
  );
}

export function Asked({ q, answer, onAnswer }: { q: Question; answer: Answer | undefined; onAnswer(a: Answer): void }) {
  const order = displayOrder(q);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="sr-only">{q.question}</legend>
      <Statement q={q} />
      {q.kind === "order" && <p className={muted}>Les étapes sont mélangées : déplace-les avec les flèches.</p>}
      {q.kind === "short" ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className={muted}>Ta réponse, en une à trois phrases</span>
          <textarea rows={3} maxLength={1500} className="rounded-lg bg-black/20 p-3" value={typeof answer === "string" ? answer : ""} onChange={(e) => onAnswer(e.target.value)} />
        </label>
      ) : q.kind === "order" ? <Ordering q={q} answer={Array.isArray(answer) ? answer : order} onAnswer={onAnswer} /> : order.map((i) => (
        <label key={i} className="flex cursor-pointer gap-3 rounded-lg bg-black/20 p-3 text-sm">
          <input type="radio" name={q.id} checked={answer === i} onChange={() => onAnswer(i)} />
          {q.options[i]!.text}
        </label>
      ))}
    </fieldset>
  );
}

/** Sans note, une réponse écrite est seulement comparée : en révision, la personne se note elle-même. */
export function Corrected({ q, answer, grade, sources, reasoning, note }: {
  q: Question; answer: Answer | undefined; grade?: Grade; sources: Record<string, string>; reasoning?: string; note?: string;
}) {
  const ok = q.kind === "short" ? grade?.correct : isCorrect(q, answer);
  const selfCheck = q.kind === "short" && !grade && typeof answer === "string" && answer.trim() !== "";
  return (
    <div className="flex flex-col gap-3">
      {!selfCheck && <p className="text-sm font-semibold">{ok ? "✓ Juste" : "✗ Faux"}</p>}
      <Statement q={q} />
      {q.kind === "short" ? (
        <div className="flex flex-col gap-2 text-sm">
          <p className="whitespace-pre-wrap"><span className="font-semibold">Ta réponse : </span>{typeof answer === "string" && answer.trim() ? answer : "aucune"}</p>
          {grade && <p>{grade.feedback}</p>}
          <p><span className="font-semibold">Réponse attendue : </span>{q.expected}</p>
          <p className="font-semibold">Points exigés</p>
          <ul className="flex flex-col gap-1">
            {q.criteria.map((c, i) => <li key={c}>{grade ? (grade.met[i] ? "✓ " : "✗ ") : "• "}{c}</li>)}
          </ul>
        </div>
      ) : q.kind === "choice" ? (
        <ul className="flex flex-col gap-2 text-sm">
          {displayOrder(q).map((i) => {
            const o = q.options[i]!;
            const label = o.correct ? (answer === i ? "Ta réponse, juste" : "Bonne réponse") : answer === i ? "Ta réponse, fausse" : null;
            return (
              <li key={i} className={`rounded-lg bg-black/20 p-3 ${label ? "" : "opacity-80"}`}>
                {label && <span className="font-semibold">{label} : </span>}{o.text}
                <p className="mt-1 text-[var(--color-text-2)]">{o.why}</p>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          {!ok && Array.isArray(answer) && <p>Ton ordre : {answer.map((i) => q.steps[i]!.text).join(" → ")}</p>}
          <p className="font-semibold">Bon ordre</p>
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            {q.steps.map((s) => <li key={s.text}>{s.text}<p className="text-[var(--color-text-2)]">{s.why}</p></li>)}
          </ol>
        </div>
      )}
      {reasoning && <p className="text-sm whitespace-pre-wrap"><span className="font-semibold">Ton raisonnement : </span>{reasoning}</p>}
      {note && <p className="text-sm"><span className="font-semibold">Où il dérape : </span>{note}</p>}
      <p>{q.explanation}</p>
      <p><span className="font-semibold">Imagine : </span>{q.example}</p>
      <details className="text-sm">
        <summary className="cursor-pointer">Relire dans le cours</summary>
        {q.support.map((s) => (
          <div key={s.text} className="mt-2">
            <p>{s.text}</p>
            {s.quote && <p className={muted}>« {s.quote.text} » {sources[s.quote.itemId]}</p>}
          </div>
        ))}
      </details>
    </div>
  );
}

/** Sous une réponse écrite comptée fausse : la faire relire, une seule fois. */
function Contesting({ done, waiting, busy, onSend }: { done?: Contest; waiting: boolean; busy: boolean; onSend(argument: string): void }) {
  const [argument, setArgument] = useState<string | null>(null);
  if (done) {
    return <p className="text-sm"><span className="font-semibold">{done.accepted ? "Note révisée après ta contestation" : "Note maintenue après ta contestation"} : </span>{done.argument}</p>;
  }
  if (waiting) return <p role="status" className="text-sm">Relecture en cours : le Correcteur regarde ta contestation.</p>;
  if (argument === null) return <button type="button" className={buttonClass} disabled={busy} onClick={() => setArgument("")}>Contester la note</button>;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <label className="flex flex-col gap-1">
        <span className={muted}>Pourquoi ta réponse devrait compter (un appel à Claude, une seule fois par question)</span>
        <textarea rows={2} maxLength={800} className="rounded-lg bg-black/20 p-3" value={argument} onChange={(e) => setArgument(e.target.value)} />
      </label>
      <button type="button" className={buttonClass} disabled={busy || !argument.trim()} onClick={() => onSend(argument)}>Faire relire</button>
    </div>
  );
}

/** Quiz de la compétence choisie, sous son cours : le passer, lire la correction, en demander un autre. */
export function QuizPanel({ quizzes, skillId }: { quizzes: Quizzes; skillId: string }) {
  const [state, setState] = useState<QuizState | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [reasons, setReasons] = useState<Reasons>({});
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);

  const refresh = async () => {
    try {
      const next = await quizzes.load(skillId);
      if (!live.current) return;
      setState(next);
      if (next?.quizId && !next.result) {
        const saved = quizzes.draft(next.quizId);
        setAnswers({ ...saved });
        setReasons({ ...quizzes.reasons(next.quizId) });
        // Réponses déjà commencées : on reprend où la personne en était.
        if (Object.keys(saved).length > 0) setOpen(true);
      }
    } catch (e) {
      if (live.current) setError(`Impossible de lire le quiz : ${String(e)}`);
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
  if (state.stale) {
    return (
      <GlassPanel aria-label="Quiz" className="flex max-w-4xl flex-col gap-4 leading-relaxed">
        <h2 className="text-lg font-semibold">Quiz</h2>
        <p className="text-sm">Ce cours vient d’une compétence fusionnée dans celle-ci. Mets-le à jour, puis passe un quiz qui couvre tout.</p>
      </GlassPanel>
    );
  }
  const { quizId, questions, result } = state;
  const answer = (q: Question, a: Answer) => {
    quizzes.draft(quizId!)[q.id] = a;
    quizzes.keep(quizId!);
    setAnswers((all) => ({ ...all, [q.id]: a }));
  };
  const reason = (q: Question, text: string) => {
    quizzes.reasons(quizId!)[q.id] = text;
    quizzes.keep(quizId!);
    setReasons((all) => ({ ...all, [q.id]: text }));
  };
  // Une remise en ordre a toujours une réponse : l’ordre affiché.
  const given: Answers = Object.fromEntries(questions.flatMap((q) => {
    const a = answers[q.id] ?? (q.kind === "order" ? displayOrder(q) : undefined);
    return a === undefined || (typeof a === "string" && !a.trim()) ? [] : [[q.id, a]];
  }));
  const left = questions.filter((q) => given[q.id] === undefined).length;
  const write = () => act("Impossible de lancer le quiz", async () => {
    setOpen(false);
    await quizzes.request(skillId);
  });
  const ready = quizId !== null && !state.expired && !result;

  return (
    <GlassPanel aria-label="Quiz" className="flex max-w-4xl flex-col gap-4 leading-relaxed">
      <h2 className="text-lg font-semibold">Quiz</h2>
      {state.pending && <p role="status" className="text-sm">Quiz en préparation : tu peux relire le cours en attendant.</p>}
      {state.grading && <p role="status" className="text-sm">Correction en cours : Claude lit tes réponses. Tu peux changer d’écran.</p>}
      {(error ?? state.notice) && <p role="alert" className="text-sm">{error ?? state.notice}</p>}
      {state.expired && !state.pending && <p className="text-sm">Les sources de ce quiz ont changé : il en faut un autre.</p>}
      {state.updated > 0 && !state.expired && !state.pending && (
        <p className="text-sm">{state.updated > 1 ? `${state.updated} passages du cours ont été mis à jour` : "Un passage du cours a été mis à jour"} depuis ce quiz : il ne porte pas dessus.{result?.passed ? " Ta réussite reste acquise." : ""}</p>
      )}
      {result && (
        <p role="status">
          {percent(result.score)} de bonnes réponses. {result.passed
            ? `Quiz réussi. ${state.projectDone ? "Ton projet est déjà validé : la compétence est acquise." : "Il reste le projet pratique pour acquérir la compétence."}`
            : `Il faut ${percent(PASS_SCORE)}. Lis les explications, puis passe un autre quiz : il insistera sur ce que tu as raté.`}
        </p>
      )}
      {(!ready || (state.updated > 0 && !open)) && (
        <button type="button" disabled={state.pending} className={buttonClass} onClick={() => void write()}>
          {quizId === null ? "Préparer le quiz" : "Préparer un autre quiz"}
        </button>
      )}
      {ready && !open && (
        <>
          <p className={muted}>{questions.length} questions difficiles, {percent(PASS_SCORE)} pour réussir. La correction arrive à la fin.{questions.some((q) => q.kind === "short") ? " Claude corrige les réponses que tu écris." : ""} Tu peux noter ton raisonnement sous chaque question.</p>
          <button type="button" className={buttonClass} onClick={() => void act("Impossible de commencer", async () => {
            await quizzes.start(skillId);
            setOpen(true);
          })}>Commencer le quiz</button>
        </>
      )}
      {(result || (ready && open)) && (
        <ol className="flex list-none flex-col gap-8">
          {questions.map((q, i) => (
            <li key={q.id} className="flex flex-col gap-2">
              <p className={muted}>Question {i + 1} sur {questions.length}</p>
              {result ? (
                <>
                  <Corrected q={q} answer={result.answers[q.id]} grade={result.grades[q.id]} sources={state.sources} reasoning={result.reasons[q.id]} note={result.notes[q.id]} />
                  {q.kind === "short" && result.grades[q.id] && (result.contests[q.id] || !result.grades[q.id]!.correct) && (
                    <Contesting done={result.contests[q.id]} waiting={state.contesting === q.id} busy={state.contesting !== null}
                      onSend={(argument) => void act("Impossible de contester", () => quizzes.contest(skillId, q.id, argument))} />
                  )}
                </>
              ) : (
                <fieldset disabled={state.grading} className="flex flex-col gap-2">
                  <Asked q={q} answer={answers[q.id]} onAnswer={(a) => answer(q, a)} />
                  {q.kind !== "short" && (
                    <label className="flex flex-col gap-1 text-sm">
                      <span className={muted}>Ton raisonnement (facultatif) : si tu te trompes, l’explication le visera</span>
                      <textarea rows={2} maxLength={800} className="rounded-lg bg-black/20 p-3" value={reasons[q.id] ?? ""} onChange={(e) => reason(q, e.target.value)} />
                    </label>
                  )}
                </fieldset>
              )}
            </li>
          ))}
        </ol>
      )}
      {ready && open && (
        <>
          {left > 0 && <p className={muted}>{left} question{left > 1 ? "s" : ""} sans réponse.</p>}
          <button type="button" disabled={left > 0 || state.grading} className={buttonClass} onClick={() => void act("Impossible de corriger", () => quizzes.submit(skillId, quizId, given, reasons))}>
            Voir ma correction
          </button>
        </>
      )}
    </GlassPanel>
  );
}
