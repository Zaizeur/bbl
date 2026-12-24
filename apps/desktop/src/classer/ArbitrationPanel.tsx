import type { Choice, Conflict, ConflictSide, Verification } from "@bbl/import";
import { useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import { VerificationBlock, type VerifyProps } from "./VerificationBlock";

export interface ArbitrationPanelProps {
  conflicts: Conflict[];
  /** Applique un choix et rend la fonction d'annulation. */
  arbitrate(conflict: Conflict, choice: Choice): Promise<() => Promise<void>>;
  onChange(): Promise<unknown>;
  /** Vérification sur le web ; absent, seuls les choix à la main sont proposés. */
  web?: VerifyProps;
}

const CHOICES: [Choice, string][] = [["keep_old", "Garder l’ancienne"], ["adopt_new", "Adopter la nouvelle"], ["both", "Les deux sont vraies"]];

const Side = ({ label, claim }: { label: string; claim: ConflictSide }) => (
  <div className="flex flex-col gap-1 rounded-lg bg-black/20 p-3">
    <h3 className="text-xs font-semibold uppercase text-[var(--color-text-2)]">{label}</h3>
    <p className="text-sm font-medium">{claim.text}</p>
    <blockquote className="text-sm opacity-80">« {claim.quote} »</blockquote>
    <p className="text-xs opacity-80">
      {[claim.title, claim.domain, claim.publishedAt ? new Date(claim.publishedAt).toLocaleDateString("fr-FR") : "date inconnue"].filter(Boolean).join(" · ")}
    </p>
  </div>
);

/** File « À arbitrer » : deux affirmations qui se contredisent, côte à côte. */
export function ArbitrationPanel({ conflicts, arbitrate, onChange, web }: ArbitrationPanelProps) {
  const [undo, setUndo] = useState<(() => Promise<void>) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    await action().catch((e: unknown) => setError(String(e)));
    await onChange();
    setBusy(false);
  };
  if (conflicts.length === 0 && !undo && !error) return null;

  return (
    <GlassPanel aria-label="À arbitrer">
      <h2 className="mb-3 text-base font-semibold">À arbitrer ({conflicts.length})</h2>
      <ul className="flex flex-col gap-4">
        {conflicts.map((c) => (
          <li key={`${c.old.id} ${c.fresh.id}`} className="flex flex-col gap-2">
            <div className="grid gap-2 md:grid-cols-2">
              <Side label="Ancienne" claim={c.old} />
              <Side label="Nouvelle" claim={c.fresh} />
            </div>
            <div className="flex flex-wrap gap-2">
              {CHOICES.map(([choice, label]) => (
                <button key={choice} type="button" disabled={busy} className="rounded-lg px-3 py-1.5 text-sm glass-2 disabled:opacity-50"
                  onClick={() => run(async () => {
                    const back = await arbitrate(c, choice);
                    setUndo(() => back);
                  })}>
                  {label}
                </button>
              ))}
            </div>
            {web && (
              <VerificationBlock conflict={c} web={web} busy={busy}
                onApply={(result: Verification) => run(async () => {
                  const back = await web.applyVerification(c, result);
                  setUndo(() => back);
                })} />
            )}
          </li>
        ))}
      </ul>
      {undo && (
        <button type="button" disabled={busy} className="mt-3 text-sm underline"
          onClick={() => run(async () => {
            await undo();
            setUndo(null);
          })}>
          Annuler le dernier arbitrage
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
    </GlassPanel>
  );
}
