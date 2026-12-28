import { useState } from "react";
import type { TreeSkill } from "./tree-data";

export interface SkillActionsProps {
  skill: TreeSkill;
  others: TreeSkill[];
  retire(id: string): Promise<void>;
  merge(from: string, into: string): Promise<void>;
  /** Appelé après une modification, avec la compétence à montrer ensuite. */
  onDone(next: string | null): void;
}

/** Retrait ou fusion, toujours en deux temps : ces actions ne s'annulent pas. */
export function SkillActions({ skill, others, retire, merge, onDone }: SkillActionsProps) {
  const [into, setInto] = useState("");
  const [asked, setAsked] = useState<"retire" | "merge" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = others.find((s) => s.id === into);
  const confirm = async () => {
    setBusy(true);
    try {
      if (asked === "merge") await merge(skill.id, into);
      else await retire(skill.id);
      onDone(asked === "merge" ? into : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const button = "self-start rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50";

  return (
    <div className="flex flex-col gap-2 border-t border-white/10 pt-3">
      {others.length > 0 && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            Fusionner dans
            <select value={into} onChange={(e) => { setInto(e.target.value); setAsked(null); }} className="rounded-lg bg-black/40 p-2">
              <option value="">Choisir…</option>
              {others.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
          <button type="button" disabled={!target} onClick={() => setAsked("merge")} className={button}>Fusionner</button>
        </>
      )}
      <button type="button" onClick={() => setAsked("retire")} className={button}>Supprimer la compétence</button>
      {asked && (
        <div role="alertdialog" aria-label="Confirmation" className="flex flex-col gap-2 text-sm">
          <p>
            {asked === "merge"
              ? `« ${skill.title} » disparaîtra et ses affirmations iront dans « ${target?.title} ».`
              : `« ${skill.title} » disparaîtra, avec sa progression, ses cours et ses révisions. Les contenus et leurs affirmations restent.`}
            {" "}Cette action ne s’annule pas.
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void confirm()} className={button}>Confirmer</button>
            <button type="button" disabled={busy} onClick={() => setAsked(null)} className={button}>Annuler</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm">{error}</p>}
    </div>
  );
}
