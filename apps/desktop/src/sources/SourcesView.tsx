import { PUBLISHERS } from "@bbl/import";
import { useState } from "react";
import type { Submission } from "../classer/InboxView";
import { GlassPanel } from "../ui/GlassPanel";

interface SourcesViewProps {
  /** Import d'un lien par la file ; absent tant que la base locale s'ouvre. */
  submit?(url: string): Promise<Submission>;
}

/** Catalogue livré avec l'app : rien n'est importé sans un clic. */
export function SourcesView({ submit }: SourcesViewProps) {
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const importPage = async (url: string) => {
    setBusy((b) => new Set(b).add(url));
    const message = await submit!(url).then((r) => r.message, (e: unknown) => String(e));
    setMessages((m) => ({ ...m, [url]: message }));
    setBusy((b) => new Set([...b].filter((u) => u !== url)));
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="px-2 text-sm text-[var(--color-text-2)]">
        Chaque import lance une analyse sur ton abonnement Claude. Seul l'éditeur d'un produit peut rendre obsolète ce
        que tu sais sur ce produit.
      </p>
      <h2 className="px-2 text-lg font-semibold">Éditeurs de modèles</h2>
      {PUBLISHERS.map((publisher) => (
        <GlassPanel key={publisher.name} aria-label={publisher.name}>
          <h3 className="font-semibold">{publisher.name}</h3>
          <ul className="mt-3 flex flex-col gap-3">
            {publisher.pages.map((page) => (
              <li key={page.url} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" disabled={!submit || busy.has(page.url)} onClick={() => void importPage(page.url)}
                  aria-label={`Importer : ${publisher.name}, ${page.label}`}
                  className="rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">
                  Importer
                </button>
                <span className="text-sm">{page.label}</span>
                <span className="break-all text-xs text-[var(--color-text-2)] select-all">{page.url}</span>
                <span role="status" className="w-full text-xs">{messages[page.url]}</span>
              </li>
            ))}
          </ul>
        </GlassPanel>
      ))}
    </div>
  );
}
