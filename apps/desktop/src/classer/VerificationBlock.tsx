import type { Conflict, Verification } from "@bbl/import";
import { useEffect, useState } from "react";

export interface VerifyProps {
  verify(conflict: Conflict): Promise<Verification>;
  verification(conflict: Conflict): Verification | Promise<Verification> | undefined;
  applyVerification(conflict: Conflict, result: Verification): Promise<() => Promise<void>>;
}

const VERDICTS = { old: "l’ancienne est juste", new: "la nouvelle est juste", both: "les deux sont vraies" };

function message(r: Exclude<Verification, { status: "verified" | "inconclusive" }>): string {
  if (r.status === "no_official") return "BBL ne connaît pas de source officielle pour ce produit : à toi de trancher.";
  if (r.status === "disabled") return "Le Vérificateur web est désactivé dans les réglages (préréglage Économe).";
  if (r.status === "rate_limited") return "Limite d’abonnement atteinte : réessaie plus tard.";
  return `La vérification a échoué : ${r.message}`;
}

/** Bouton « Vérifier sur le web » d'une contradiction, et la réponse : rien ne change sans « Appliquer ». */
export function VerificationBlock({ conflict, web, busy, onApply }: { conflict: Conflict; web: VerifyProps; busy: boolean; onApply(result: Verification): void }) {
  const [result, setResult] = useState<Verification>();
  const [searching, setSearching] = useState(false);
  const follow = (answer: Verification | Promise<Verification>) => {
    setSearching(true);
    void Promise.resolve(answer).then((r) => {
      setResult(r);
      setSearching(false);
    });
  };
  // Une réponse demandée avant de changer d'écran est reprise telle quelle.
  useEffect(() => {
    const known = web.verification(conflict);
    if (known) follow(known);
  }, [conflict.old.id, conflict.fresh.id]);

  return (
    <div className="flex flex-col gap-2 text-sm">
      {result?.status !== "verified" && (
        <button type="button" disabled={searching || busy} className="self-start rounded-lg px-3 py-1.5 glass-2 disabled:opacity-50"
          onClick={() => follow(web.verify(conflict))}>
          Vérifier sur le web
        </button>
      )}
      {searching && <p role="status">Claude cherche dans les sources officielles, cela peut prendre quelques minutes…</p>}
      {!searching && result && (
        <div role="status" className="flex flex-col gap-1 rounded-lg bg-black/20 p-3">
          {result.status === "verified" ? (
            <>
              <p className="font-medium">Source officielle {result.publisher} : {VERDICTS[result.verdict]}.</p>
              <p>{result.explanation}</p>
              <blockquote className="opacity-80">« {result.quote} »</blockquote>
              <p className="select-all break-all text-xs opacity-80">{result.url}</p>
              <button type="button" disabled={busy} className="self-start rounded-lg px-3 py-1.5 glass-2 disabled:opacity-50"
                onClick={() => onApply(result)}>
                Appliquer ce verdict
              </button>
            </>
          ) : result.status === "inconclusive" ? (
            <>
              <p className="font-medium">{result.reason}</p>
              <p>Réponse de Claude, non vérifiée : {result.explanation}</p>
              {result.url && <p className="select-all break-all text-xs opacity-80">{result.url}</p>}
            </>
          ) : (
            <p>{message(result)}</p>
          )}
        </div>
      )}
    </div>
  );
}
