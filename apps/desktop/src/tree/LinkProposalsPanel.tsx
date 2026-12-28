import type { LinkProposal, LinkProposals } from "@bbl/import";
import { useEffect, useRef, useState } from "react";
import { resumeLabel } from "../classer/runtime";
import type { LinkFinder } from "./link-finder";
import type { SkillLinksProps } from "./SkillLinks";
import type { Tree } from "./tree-data";

export interface LinkProposalsPanelProps {
  tree: Tree;
  finder: LinkFinder;
  link: SkillLinksProps["link"];
  /** Relit l'arbre : un import a pu le changer pendant que l'écran était ouvert. */
  reload(): Promise<void>;
}

const problem = (r: LinkProposals): string | null =>
  r.status === "disabled" ? "L’Extracteur est désactivé dans les réglages : c’est lui qui propose les liens."
    : r.status === "rate_limited" ? `Limite d’abonnement atteinte : réessaie ${r.resumeAt ? resumeLabel(new Date(r.resumeAt), new Date()) : "plus tard"}.`
      : r.status === "error" ? `Claude n’a pas pu répondre : ${r.message}` : null;

/** Liens proposés par Claude à la demande ; aucun n'est posé sans un clic. */
export function LinkProposalsPanel({ tree, finder, link, reload }: LinkProposalsPanelProps) {
  // Relu à chaque rendu : retirer un lien dans la fiche peut aussi écarter une proposition.
  const known = finder.current();
  const result = known instanceof Promise ? null : known;
  const [searching, setSearching] = useState(known instanceof Promise);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, setRestored] = useState(false);
  const shown = useRef(true);
  const search = async () => {
    setSearching(true);
    setError(null);
    await finder.find();
    // Claude a vu l'arbre du moment, peut-être plus récent que celui de l'écran.
    await reload();
    if (!shown.current) return;
    setSearching(false);
  };
  useEffect(() => {
    shown.current = true;
    // Appel lancé avant un changement d'écran : on attend sa réponse, sans en refaire un.
    if (finder.current() instanceof Promise) void search();
    else void finder.restore().then(() => shown.current && setRestored(true), () => {});
    return () => {
      shown.current = false;
    };
  }, []);

  const title = new Map(tree.skills.map((s) => [s.id, s.title]));
  // L'arbre a pu changer depuis la réponse : une paire reliée ou une compétence disparue n'est plus à proposer.
  const open = result?.status !== "done" ? [] : result.proposals.filter((p) => title.has(p.fromId) && title.has(p.toId)
    && !tree.edges.some((e) => (e.fromId === p.fromId && e.toId === p.toId) || (e.fromId === p.toId && e.toId === p.fromId)));
  const add = async (list: LinkProposal[]) => {
    setBusy(true);
    setError(null);
    const failed: string[] = [];
    for (const p of list) {
      try {
        await link(p.toId, p.fromId, p.type === "prerequisite" ? "needed_first" : "neighbor", false);
      } catch (e) {
        failed.push(`« ${title.get(p.fromId)} » et « ${title.get(p.toId)} » : ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    await reload();
    if (!shown.current) return;
    setError(failed.length > 0 ? failed.join(" ") : null);
    setBusy(false);
  };
  const ignore = async (p: LinkProposal) => {
    setBusy(true);
    setError(null);
    try {
      await finder.ignore(p);
    } catch (e) {
      if (shown.current) setError(e instanceof Error ? e.message : String(e));
    }
    if (shown.current) setBusy(false);
  };
  const button = "shrink-0 rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50";
  const trouble = result && problem(result);

  return (
    <section aria-label="Liens proposés" className="mt-3 flex flex-col gap-2 border-t border-white/10 pt-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={searching || busy} onClick={() => void search()} className={button}>Proposer les liens manquants</button>
        <p role="status" className="text-sm text-[var(--color-text-2)]">
          {searching ? "Claude cherche les liens manquants…"
            : trouble ? ""
              : !result ? "Un appel à Claude (Sonnet au moins). Tu valides chaque lien avant qu’il soit posé."
                : open.length > 0 ? `${open.length} ${open.length > 1 ? "liens proposés" : "lien proposé"}.`
                  : "Aucun lien à proposer."}
        </p>
        {open.length > 1 && !searching && (
          <button type="button" disabled={busy} onClick={() => void add(open)} className={button}>Tout ajouter</button>
        )}
      </div>
      {(trouble || error) && <p role="alert" className="text-sm">{trouble || error}</p>}
      {!searching && open.length > 0 && (
        <ul className="flex flex-col gap-1">
          {open.map((p) => (
            <li key={`${p.fromId} ${p.toId}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm">
              <div className="min-w-60 flex-1">
                <p>
                  <strong className="font-semibold">{title.get(p.fromId)}</strong>
                  {p.type === "prerequisite" ? " à savoir avant " : " voisine de "}
                  <strong className="font-semibold">{title.get(p.toId)}</strong>
                </p>
                <p className="text-[var(--color-text-2)]">{p.why}</p>
              </div>
              <button type="button" disabled={busy} aria-label={`Ajouter le lien entre ${title.get(p.fromId)} et ${title.get(p.toId)}`}
                onClick={() => void add([p])} className={button}>Ajouter</button>
              <button type="button" disabled={busy} aria-label={`Ignorer le lien entre ${title.get(p.fromId)} et ${title.get(p.toId)}`}
                onClick={() => void ignore(p)} className={button}>Ignorer</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
