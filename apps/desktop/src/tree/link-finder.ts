import type { LinkProposal, LinkProposals } from "@bbl/import";

/** Propositions de liens, gardées hors de l'écran : en changer ne doit ni perdre une réponse ni repayer l'appel. */
export interface LinkFinder {
  current(): LinkProposals | Promise<LinkProposals> | null;
  /** Un appel à Claude, seulement sur demande. Un double clic partage le même appel. */
  find(): Promise<LinkProposals>;
  /** Refuse une proposition pour de bon : ni Claude ni un import ne la referont. */
  ignore(p: LinkProposal): Promise<void>;
  /** Reprend les propositions reçues avant la fermeture de l'app. */
  restore(): Promise<void>;
  /** Oublie la proposition d'une paire que l'utilisateur vient de séparer. */
  drop(one: string, other: string): void;
}

export interface LinkStore {
  read(): Promise<LinkProposals | null>;
  write(result: LinkProposals): void;
}

export function createLinkFinder(
  propose: () => Promise<LinkProposals>, refuse: (one: string, other: string) => Promise<void>, store?: LinkStore,
): LinkFinder {
  let current: LinkProposals | Promise<LinkProposals> | null = null;
  /** Une panne ne cache pas les propositions déjà payées : elles se reprennent comme après une relance. */
  const holds = () => current instanceof Promise || current?.status === "done";
  const restore = async () => {
    const saved = holds() ? null : await store?.read();
    // Un appel lancé pendant la lecture l'emporte.
    if (saved && !holds()) current = saved;
  };
  const forget = (one: string, other: string) => {
    if (!current || current instanceof Promise || current.status !== "done") return;
    const same = (p: LinkProposal) => (p.fromId === one && p.toId === other) || (p.fromId === other && p.toId === one);
    current = { ...current, proposals: current.proposals.filter((p) => !same(p)) };
    store?.write(current);
  };
  /** Avant la fin de la reprise, la paire est retirée des propositions gardées. */
  const drop = (one: string, other: string): void => {
    // Recherche en cours : si elle échoue, ce sont les propositions gardées qui reviendront.
    if (current instanceof Promise) return void current.then(() => drop(one, other));
    if (holds() || !store) return forget(one, other);
    void restore().then(() => forget(one, other), () => {});
  };
  return {
    current: () => current,
    drop,
    find: () => {
      if (current instanceof Promise) return current;
      const call = propose()
        .catch((e: unknown): LinkProposals => ({ status: "error", message: e instanceof Error ? e.message : String(e) }))
        .then((r) => {
          // Une panne ne remplace pas des propositions déjà payées.
          if (r.status === "done") store?.write(r);
          return (current = r);
        });
      current = call;
      return call;
    },
    restore,
    ignore: async (p) => {
      await refuse(p.fromId, p.toId);
      drop(p.fromId, p.toId);
    },
  };
}
