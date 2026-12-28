import { PEOPLE, PEOPLE_VERIFIED_ON, PUBLISHERS, type Person, type TrustedSource } from "@bbl/import";
import { useEffect, useState } from "react";
import { reclassifiedMessage, submitMessage, type Submission } from "../classer/InboxView";
import type { Trust } from "../classer/runtime";
import { GlassPanel } from "../ui/GlassPanel";
import { WatchPanel, type Watch } from "./WatchPanel";

interface SourcesViewProps {
  /** Import d'un lien par la file ; absent tant que la base locale s'ouvre. */
  submit?(url: string): Promise<Submission>;
  /** Relit une page déjà importée. */
  refresh?(url: string): Promise<Submission>;
  watch?: Watch;
  /** Sources jugées fiables et personnes retirées. */
  trust?: Trust;
}

/** Catalogue livré avec l'app : rien n'est importé sans un clic. */
export function SourcesView({ submit, refresh, watch, trust }: SourcesViewProps) {
  const [choices, setChoices] = useState<{ trusted: TrustedSource[]; removedPeople: string[] }>({ trusted: [], removedPeople: [] });
  const [choosing, setChoosing] = useState(false);
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const reload = () => trust?.list().then(setChoices, (e: unknown) => setNotice(String(e)));
  useEffect(() => void reload(), [trust]);

  /** Un seul changement à la fois : il reclasse des contenus. Vrai si le choix est enregistré. */
  const choose = async (action: () => Promise<number | null>) => {
    setChoosing(true);
    const moved = await action().catch((e: unknown) => String(e));
    setNotice(typeof moved === "string" ? moved : moved === null
      ? "Adresse non reconnue : donne un site, ou un compte (github.com/nom, x.com/nom). Ni forum ni YouTube."
      : reclassifiedMessage(moved));
    await reload();
    setChoosing(false);
    return typeof moved === "number";
  };
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  // Pages que l'import a dites déjà connues : on propose de les relire.
  const [known, setKnown] = useState<ReadonlySet<string>>(new Set());

  const run = async (url: string, action: (url: string) => Promise<Submission>) => {
    setBusy((b) => new Set(b).add(url));
    const message = await action(url).then((r) => r.message, (e: unknown) => String(e));
    if (message === submitMessage("already_imported")) setKnown((k) => new Set(k).add(url));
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
      <GlassPanel aria-label="Mes sources fiables">
        <h2 className="text-lg font-semibold">Mes sources fiables</h2>
        <p className="mt-1 text-sm text-[var(--color-text-2)]">
          Ce que tu ajoutes compte comme « crédible » : ça peut contester ce que tu sais, jamais le rendre obsolète.
          Un texte collé ne l'est jamais. Donne le même nom aux adresses d'une même personne.
        </p>
        <ul className="mt-3 flex flex-col gap-2">
          {choices.trusted.map((s) => (
            <li key={s.key} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="break-all">{s.name === s.key ? s.key : `${s.name} : ${s.key}`}</span>
              <button type="button" disabled={choosing} aria-label={`Retirer ${s.key}`}
                onClick={() => void choose(() => trust!.remove(s.key))} className="rounded-lg px-2 py-0.5 text-xs glass-2 disabled:opacity-50">
                Retirer
              </button>
            </li>
          ))}
        </ul>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => {
          e.preventDefault();
          if (address.trim()) void choose(() => trust!.add(address, name)).then((ok) => ok && setAddress(""));
        }}>
          <input aria-label="Nom de la source" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Nom (facultatif)" className="rounded-lg px-3 py-1 text-sm glass-2" />
          <input aria-label="Adresse du site ou du compte" value={address} onChange={(e) => setAddress(e.target.value)}
            placeholder="exemple.dev ou github.com/nom" className="min-w-64 flex-1 rounded-lg px-3 py-1 text-sm glass-2" />
          <button type="submit" disabled={!trust || choosing || !address.trim()} className="rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">
            Juger fiable
          </button>
        </form>
        <p role="status" className="mt-2 text-xs">{notice}</p>
      </GlassPanel>
      <h2 className="px-2 text-lg font-semibold">Éditeurs de modèles</h2>
      {PUBLISHERS.map((publisher) => (
        <GlassPanel key={publisher.name} aria-label={publisher.name}>
          <h3 className="font-semibold">{publisher.name}</h3>
          <ul className="mt-3 flex flex-col gap-3">
            {publisher.pages.map((page) => (
              <li key={page.url} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" disabled={!submit || busy.has(page.url)} onClick={() => void run(page.url, submit!)}
                  aria-label={`Importer : ${publisher.name}, ${page.label}`}
                  className="rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">
                  Importer
                </button>
                {refresh && known.has(page.url) && (
                  <button type="button" disabled={busy.has(page.url)} onClick={() => void run(page.url, refresh)}
                    aria-label={`Vérifier les changements : ${publisher.name}, ${page.label}`}
                    className="rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">
                    Vérifier les changements
                  </button>
                )}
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
      <People title="Équipes des éditeurs" people={PEOPLE.filter((p) => p.publisher)}
        removed={choices.removedPeople} busy={choosing} set={trust && ((id, on) => void choose(() => trust.person(id, on)))} />
      <People title="Experts reconnus" people={PEOPLE.filter((p) => !p.publisher)}
        removed={choices.removedPeople} busy={choosing} set={trust && ((id, on) => void choose(() => trust.person(id, on)))} />
    </div>
  );
}

interface PeopleProps {
  title: string;
  people: readonly Person[];
  removed: readonly string[];
  busy: boolean;
  set?: (id: string, trusted: boolean) => void;
}

function People({ title, people, removed, busy, set }: PeopleProps) {
  return (
    <GlassPanel aria-label={title}>
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-3 flex flex-col gap-2">
        {people.map((p) => (
          <li key={p.id}>
            <details>
              <summary className="cursor-pointer text-sm">
                {p.name} <span className="text-[var(--color-text-2)]">: {p.role}</span>
                {removed.includes(p.id) && <span> (retirée)</span>}
              </summary>
              <div className="mt-1 flex flex-col gap-1 pl-4 text-xs">
                <p>{p.why}</p>
                {set && (
                  <button type="button" disabled={busy} onClick={() => set(p.id, removed.includes(p.id))}
                    aria-label={`${removed.includes(p.id) ? "Remettre" : "Retirer"} ${p.name}`}
                    className="self-start rounded-lg px-2 py-0.5 glass-2 disabled:opacity-50">
                    {removed.includes(p.id) ? "Remettre dans le catalogue" : "Ne plus la juger crédible"}
                  </button>
                )}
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
