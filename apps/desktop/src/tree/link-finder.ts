import type { LinkProposal, LinkProposals } from "@bbl/import";

/** Propositions de liens, gardées hors de l'écran : en changer ne doit ni perdre une réponse ni repayer l'appel. */
export interface LinkFinder {
  current(): LinkProposals | Promise<LinkProposals> | null;
  /** Un appel à Claude, seulement sur demande. Un double clic partage le même appel. */
  find(): Promise<LinkProposals>;
  /** Refuse une proposition pour de bon : ni Claude ni un import ne la referont. */
  ignore(p: LinkProposal): Promise<void>;
  /** Oublie la proposition d'une paire que l'utilisateur vient de séparer. */
  drop(one: string, other: string): void;
}

export function createLinkFinder(propose: () => Promise<LinkProposals>, refuse: (one: string, other: string) => Promise<void>): LinkFinder {
  let current: LinkProposals | Promise<LinkProposals> | null = null;
  const drop = (one: string, other: string) => {
    if (!current || current instanceof Promise || current.status !== "done") return;
    const same = (p: LinkProposal) => (p.fromId === one && p.toId === other) || (p.fromId === other && p.toId === one);
    current = { ...current, proposals: current.proposals.filter((p) => !same(p)) };
  };
  return {
    current: () => current,
    drop,
    find: () => {
      if (current instanceof Promise) return current;
      const call = propose()
        .catch((e: unknown): LinkProposals => ({ status: "error", message: e instanceof Error ? e.message : String(e) }))
        .then((r) => (current = r));
      current = call;
      return call;
    },
    ignore: async (p) => {
      await refuse(p.fromId, p.toId);
      drop(p.fromId, p.toId);
    },
  };
}
