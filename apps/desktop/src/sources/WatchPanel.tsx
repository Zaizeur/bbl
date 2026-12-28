import { followedSource, WATCH_DAYS, WATCH_SOURCES, type WatchResult, type WatchSource } from "@bbl/import";
import { useState } from "react";
import { settingsStore } from "../db/settings-store";
import type { Submission } from "../classer/InboxView";
import { GlassPanel } from "../ui/GlassPanel";

export type Watch = (sources: readonly WatchSource[], skip: ReadonlySet<string>) => Promise<WatchResult>;

const KEY = "bbl.veille.v1";

interface Choice {
  /** Sources proposées décochées : une nouvelle source de l'app est ainsi cochée d'office. */
  off: string[];
  /** Adresses des flux et dépôts ajoutés par la personne. */
  feeds: string[];
  /** Nom donné à une adresse ajoutée. */
  names: Record<string, string>;
}

function loadChoice(): Choice {
  try {
    const v = JSON.parse(settingsStore.getItem(KEY) ?? "null") as Partial<Choice> | null;
    const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
    const names = Object.entries(v?.names ?? {}).filter(([, n]) => typeof n === "string");
    return { off: strings(v?.off), feeds: strings(v?.feeds), names: Object.fromEntries(names) };
  } catch {
    return { off: [], feeds: [], names: {} };
  }
}

const DISMISSED_KEY = "bbl.veille.ecartes.v1";
const DISMISSED_MAX = 1000;

interface Dismissed {
  url: string;
  title: string;
}

function loadDismissed(): Dismissed[] {
  try {
    const v: unknown = JSON.parse(settingsStore.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((d): d is Dismissed => typeof d?.url === "string" && typeof d?.title === "string") : [];
  } catch {
    return [];
  }
}

interface WatchPanelProps {
  watch: Watch;
  submit(url: string): Promise<Submission>;
}

/** Rien n'est interrogé sans le bouton, rien n'est importé sans une case cochée. */
export function WatchPanel({ watch, submit }: WatchPanelProps) {
  const [choice, setChoice] = useState(loadChoice);
  const [feed, setFeed] = useState("");
  const [name, setName] = useState("");
  const [feedError, setFeedError] = useState("");
  const [result, setResult] = useState<WatchResult | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"watch" | "import" | null>(null);
  const [failure, setFailure] = useState("");
  const [dismissed, setDismissed] = useState(loadDismissed);

  const save = (next: Choice) => {
    setChoice(next);
    settingsStore.setItem(KEY, JSON.stringify(next));
  };
  const sources = [...WATCH_SOURCES.filter((s) => !choice.off.includes(s.id)), ...choice.feeds.map((url) => followedSource(url, choice.names[url]))];

  const addFeed = () => {
    const url = feed.trim();
    if (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) return setFeedError("Colle l'adresse complète d'un flux ou d'un dépôt GitHub (https://…).");
    setFeedError("");
    setFeed("");
    setName("");
    // Ajouter de nouveau une adresse change son nom.
    const names = name.trim() ? { ...choice.names, [url]: name.trim() } : choice.names;
    save({ ...choice, names, feeds: choice.feeds.includes(url) ? choice.feeds : [...choice.feeds, url] });
  };

  const launch = async () => {
    setBusy("watch");
    setFailure("");
    setResult(null);
    setPicked(new Set());
    setMessages({});
    await watch(sources, new Set(dismissed.map((d) => d.url))).then(setResult, (e: unknown) => setFailure(String(e)));
    setBusy(null);
  };

  const importPicked = async () => {
    setBusy("import");
    for (const url of picked) {
      let accepted = false;
      const message = await submit(url).then((r) => ((accepted = r.accepted), r.message), (e: unknown) => String(e));
      setMessages((m) => ({ ...m, [url]: message }));
      // Un échec reste coché, pour réessayer.
      if (accepted) setPicked((p) => new Set([...p].filter((u) => u !== url)));
    }
    setBusy(null);
  };

  const saveDismissed = (next: Dismissed[]) => {
    setDismissed(next);
    settingsStore.setItem(DISMISSED_KEY, JSON.stringify(next));
  };

  /** Écarte la ligne et les mêmes annonces chez d'autres sources. */
  const dismiss = (item: WatchResult["items"][number]) => {
    const gone = [item, ...(item.also ?? [])].map(({ url, title }) => ({ url, title }));
    const urls = new Set(gone.map((g) => g.url));
    saveDismissed([...gone, ...dismissed.filter((d) => !urls.has(d.url))].slice(0, DISMISSED_MAX));
    setResult((r) => r && { ...r, items: r.items.filter((i) => i.url !== item.url) });
    setPicked((p) => new Set([...p].filter((u) => !urls.has(u))));
  };

  const toggle = (url: string) => setPicked((p) => new Set(p.has(url) ? [...p].filter((u) => u !== url) : [...p, url]));

  const line = (item: WatchResult["items"][number], reasons: string[] = []) => (
    <>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={picked.has(item.url)} disabled={busy !== null} onChange={() => toggle(item.url)} />
        <span>
          {item.title}
          {reasons.length > 0 && <span className="block text-xs font-semibold">{reasons.slice(0, 2).join(" · ")}</span>}
          <span className="block break-all text-xs text-[var(--color-text-2)]">
            {item.source}, {new Date(item.publishedAt).toLocaleDateString("fr-FR")} · {item.url}
          </span>
        </span>
      </label>
      <span role="status" className="block pl-6 text-xs">{messages[item.url]}</span>
    </>
  );

  return (
    <GlassPanel aria-label="Veille">
      <h2 className="text-lg font-semibold">Veille</h2>
      <p className="mt-1 text-sm text-[var(--color-text-2)]">
        Cherche les nouveautés des {WATCH_DAYS} derniers jours, seulement quand tu le demandes. La recherche ne consomme
        rien de ton abonnement ; seul l'import de ce que tu coches lance une analyse.
      </p>
      <details className="mt-3">
        <summary className="cursor-pointer text-sm">Sources suivies ({sources.length})</summary>
        <ul className="mt-2 flex flex-col gap-1 pl-4 text-sm">
          {WATCH_SOURCES.map((s) => (
            <li key={s.id}>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={!choice.off.includes(s.id)} disabled={busy !== null}
                  onChange={(e) => save({ ...choice, off: e.target.checked ? choice.off.filter((i) => i !== s.id) : [...choice.off, s.id] })} />
                {s.label}
              </label>
            </li>
          ))}
          {choice.feeds.map((url) => (
            <li key={url} className="flex flex-wrap items-center gap-2">
              <span className="break-all">{choice.names[url] ? `${choice.names[url]} : ${url}` : url}</span>
              <button type="button" disabled={busy !== null} aria-label={`Retirer la source ${url}`} className="rounded-lg px-2 py-0.5 text-xs glass-2"
                onClick={() => save({ ...choice, feeds: choice.feeds.filter((f) => f !== url),
                  names: Object.fromEntries(Object.entries(choice.names).filter(([u]) => u !== url)) })}>
                Retirer
              </button>
            </li>
          ))}
        </ul>
        <form className="mt-2 flex flex-wrap gap-2 pl-4" onSubmit={(e) => (e.preventDefault(), addFeed())}>
          <input aria-label="Nom de la personne ou du projet" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Nom (facultatif)" className="rounded-lg px-3 py-1 text-sm glass-2" />
          <input aria-label="Adresse d'un flux ou d'un dépôt GitHub" value={feed} onChange={(e) => setFeed(e.target.value)}
            placeholder="Flux RSS ou Atom, ou dépôt GitHub" className="min-w-64 flex-1 rounded-lg px-3 py-1 text-sm glass-2" />
          <button type="submit" disabled={busy !== null} className="rounded-lg px-3 py-1 text-sm glass-2">Ajouter</button>
          <span role="alert" className="w-full text-xs">{feedError}</span>
          <span className="w-full text-xs text-[var(--color-text-2)]">Une source que tu ajoutes n'est jamais traitée comme officielle à cause de ce réglage.</span>
        </form>
      </details>
      <button type="button" disabled={busy !== null || sources.length === 0} onClick={() => void launch()}
        className="mt-3 rounded-lg px-4 py-2 text-sm font-semibold glass-2 disabled:opacity-50">
        {busy === "watch" ? "Recherche en cours…" : "Lancer la veille"}
      </button>
      <p role="alert" className="text-sm">{failure}</p>
      {result && (
        <div className="mt-3 flex flex-col gap-3">
          {result.errors.map((e) => (
            <p key={`${e.source} ${e.message}`} className="text-xs">{e.source} : {e.message}</p>
          ))}
          {result.items.length === 0 && (
            <p role="status" className="text-sm">
              {result.errors.length ? "Rien à proposer, mais des sources n'ont pas pu être lues." : "Aucune nouveauté à importer."}
            </p>
          )}
          <ul className="flex flex-col gap-2">
            {result.items.map((item) => (
              <li key={item.url}>
                {line(item, item.reasons)}
                <button type="button" disabled={busy !== null} aria-label={`Écarter ${item.title}`}
                  className="ml-6 rounded-lg px-2 py-0.5 text-xs glass-2" onClick={() => dismiss(item)}>
                  Écarter
                </button>
                {!!item.also?.length && (
                  <details className="pl-6 text-xs">
                    <summary className="cursor-pointer">Même annonce ailleurs ({item.also.length})</summary>
                    <ul className="mt-1 flex flex-col gap-2">{item.also.map((o) => <li key={o.url}>{line(o)}</li>)}</ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
          {result.items.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={busy !== null || picked.size === 0} onClick={() => void importPicked()}
                className="rounded-lg px-4 py-2 text-sm glass-2 disabled:opacity-50">
                Importer la sélection ({picked.size})
              </button>
              {picked.size > 0 && (
                <span className="text-xs text-[var(--color-text-2)]">
                  Au moins {picked.size} appel{picked.size > 1 ? "s" : ""} à Claude sur ton abonnement, davantage pour les textes longs.
                </span>
              )}
            </div>
          )}
        </div>
      )}
      {dismissed.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer">Écartées ({dismissed.length})</summary>
          <p className="mt-1 text-xs text-[var(--color-text-2)]">Elles ne sont plus proposées. Une nouveauté remise revient à la prochaine veille.</p>
          <ul className="mt-2 flex flex-col gap-1 pl-4">
            {dismissed.map((d) => (
              <li key={d.url} className="flex flex-wrap items-center gap-2">
                <span className="break-all">{d.title}</span>
                <button type="button" disabled={busy !== null} aria-label={`Remettre ${d.title}`} className="rounded-lg px-2 py-0.5 text-xs glass-2"
                  onClick={() => saveDismissed(dismissed.filter((x) => x.url !== d.url))}>
                  Remettre
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </GlassPanel>
  );
}
