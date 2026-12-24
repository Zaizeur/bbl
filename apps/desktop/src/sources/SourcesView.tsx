import { PEOPLE, PEOPLE_VERIFIED_ON, PUBLISHERS, type Person } from "@bbl/import";
import { useState } from "react";
import type { Submission } from "../classer/InboxView";
import { GlassPanel } from "../ui/GlassPanel";
import { WatchPanel, type Watch } from "./WatchPanel";

interface SourcesViewProps {
  /** Import d'un lien par la file ; absent tant que la base locale s'ouvre. */
  submit?(url: string): Promise<Submission>;
  watch?: Watch;
}

/** Catalogue livré avec l'app : rien n'est importé sans un clic. */
export function SourcesView({ submit, watch }: SourcesViewProps) {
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
      {submit && watch && <WatchPanel watch={watch} submit={submit} />}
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
      <h2 className="px-2 text-lg font-semibold">Personnes</h2>
      <p className="px-2 text-sm text-[var(--color-text-2)]">
        Importe un lien de leur site, de leur dépôt ou un de leurs posts X depuis la Boîte de réception : il est classé
        « crédible ». Un texte collé ne l'est jamais. Fiches vérifiées le {PEOPLE_VERIFIED_ON}.
      </p>
      <People title="Équipes des éditeurs" people={PEOPLE.filter((p) => p.publisher)} />
      <People title="Experts reconnus" people={PEOPLE.filter((p) => !p.publisher)} />
    </div>
  );
}

function People({ title, people }: { title: string; people: readonly Person[] }) {
  return (
    <GlassPanel aria-label={title}>
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-3 flex flex-col gap-2">
        {people.map((p) => (
          <li key={p.id}>
            <details>
              <summary className="cursor-pointer text-sm">
                {p.name} <span className="text-[var(--color-text-2)]">: {p.role}</span>
              </summary>
              <div className="mt-1 flex flex-col gap-1 pl-4 text-xs">
                <p>{p.why}</p>
                <p className="break-all text-[var(--color-text-2)] select-all">
                  {[...(p.sites ?? []).map((s) => `https://${s}`), p.github && `https://github.com/${p.github}`,
                    p.x && `https://x.com/${p.x}`].filter(Boolean).join("  ·  ")}
                </p>
                <p className="break-all text-[var(--color-text-2)]">Vérifié sur : <span className="select-all">{p.proof}</span></p>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </GlassPanel>
  );
}
