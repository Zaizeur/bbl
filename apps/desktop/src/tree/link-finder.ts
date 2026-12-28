import type { LinkProposal, LinkProposals } from "@bbl/import";

/** Propositions de liens, gardées hors de l'écran : en changer ne doit ni perdre une réponse ni repayer l'appel. */
export interface LinkFinder {
  current(): LinkProposals | Promise<LinkProposals> | null;
  /** Un appel à Claude, seulement sur demande. Un double clic partage le même appel. */
  find(): Promise<LinkProposals>;
  /** Écarte une proposition jusqu'à la fermeture de l'app, même si Claude la refait. */
  ignore(p: LinkProposal): void;
}

const pairKey = (p: LinkProposal) => [p.fromId, p.toId].sort().join(" ");

export function createLinkFinder(propose: () => Promise<LinkProposals>): LinkFinder {
  const ignored = new Set<string>();
  let current: LinkProposals | Promise<LinkProposals> | null = null;
  const clean = (r: LinkProposals): LinkProposals =>
    r.status === "done" ? { ...r, proposals: r.proposals.filter((p) => !ignored.has(pairKey(p))) } : r;
  return {
    current: () => current,
    find: () => {
      if (current instanceof Promise) return current;
      const call = propose()
        .catch((e: unknown): LinkProposals => ({ status: "error", message: e instanceof Error ? e.message : String(e) }))
        .then((r) => (current = clean(r)));
      current = call;
      return call;
    },
    ignore: (p) => {
      ignored.add(pairKey(p));
      if (current && !(current instanceof Promise)) current = clean(current);
    },
  };
}
