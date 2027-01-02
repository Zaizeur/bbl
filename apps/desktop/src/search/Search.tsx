import { bareQuote } from "@bbl/import";
import { useEffect, useMemo, useRef, useState } from "react";
import { keepFocusInside } from "../capture/Capture";
import { Diode } from "../ui/Diode";
import { locate, search, snippet, type Entry, type Freshness, type Index, type SourceDoc } from "./engine";

export interface SearchProps {
  load(): Promise<Index>;
  openSkill(skillId: string): void;
  openPassage(skillId: string, anchor: string): void;
}

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "date inconnue");

const State = ({ freshness }: { freshness: Freshness }) => (
  <span className="inline-flex shrink-0 items-center gap-1 text-xs">
    <span aria-hidden><Diode color={freshness.color} size={12} /></span>
    {freshness.label}
  </span>
);

/** Recherche dans ses savoirs : Ctrl+K depuis n'importe quel écran. */
export function Search({ load, openSkill, openPassage }: SearchProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<Index | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [shown, setShown] = useState<Entry | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const show = () => {
    // Une autre fenêtre modale (Capturer) est déjà ouverte : on ne les empile pas.
    if (document.querySelector('[aria-modal="true"]')) return void field.current?.focus();
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab" && dialog.current) keepFocusInside(e, dialog.current);
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show();
      }
      // Changer d'écran au clavier ferme la recherche : elle cacherait l'écran demandé.
      if (e.altKey && !e.ctrlKey && /^[1-9]$/.test(e.key)) {
        opener.current = null;
        setOpen(false);
        setShown(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    // Relu à chaque ouverture : des imports ont pu avancer en arrière-plan.
    load().then(
      (next) => live && (setIndex(next), setError(null)),
      (e: unknown) => live && setError(`Base locale indisponible : ${String(e)}`),
    );
    return () => {
      live = false;
    };
  }, [open]);

  useEffect(() => {
    if (open && !shown) field.current?.focus();
  }, [open, shown]);

  /** La prochaine ouverture repart du champ de recherche, pas de la dernière fiche. */
  const dismiss = () => {
    setOpen(false);
    setShown(null);
  };
  const close = dismiss;
  const leave = (go: () => void) => {
    opener.current = null;
    dismiss();
    go();
  };

  useEffect(() => {
    if (open || !opener.current) return;
    // Le bouton « Rechercher » est recréé à la fermeture.
    (opener.current.isConnected ? opener.current : trigger.current)?.focus();
    opener.current = null;
  }, [open]);

  // Gardés d'un affichage à l'autre : survoler la liste ne refait ni la recherche ni les extraits.
  const groups = useMemo(() => (index ? search(index.entries, query) : []), [index, query]);
  const snippets = useMemo(() => new Map(groups.flatMap((g) => g.hits).map((h) => [h.key, h.body && snippet(h.body, query)])), [groups]);
  const hits = groups.flatMap((g) => g.hits);
  const current = hits[Math.min(active, hits.length - 1)];

  const choose = (e: Entry) => {
    if (e.kind === "skill") leave(() => openSkill(e.skillId!));
    else if (e.kind === "passage") leave(() => openPassage(e.skillId!, e.anchor!));
    else setShown(e);
  };

  useEffect(() => {
    if (current) document.getElementById(`hit-${current.key}`)?.scrollIntoView?.({ block: "nearest" });
  }, [current?.key]);

  if (!open) {
    return (
      <button ref={trigger} type="button" aria-keyshortcuts="Control+K" onClick={show} className="glass-2 shrink-0 self-start rounded-full px-4 py-2 text-sm">
        Rechercher (Ctrl+K)
      </button>
    );
  }
  const doc = shown && index?.sources.get(shown.itemId!);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-[var(--veil)] p-4 pt-16"
      onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label="Rechercher"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          if (shown) setShown(null);
          else close();
        }}
        className="flex max-h-[80vh] w-full max-w-2xl flex-col gap-3 rounded-2xl border border-white/10 bg-[var(--color-bg-1)] p-4">
        {doc ? (
          <Sheet doc={doc} quote={shown.quote} query={query} back={() => setShown(null)} close={close}
            openSkill={(id) => leave(() => openSkill(id))} />
        ) : (
          <>
            <input ref={field} type="text" role="combobox" aria-label="Rechercher dans tes savoirs" aria-expanded={hits.length > 0}
              aria-controls="search-results" aria-activedescendant={current ? `hit-${current.key}` : undefined} autoComplete="off"
              placeholder="Compétence, savoir, source, passage de cours…" value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length > 0) {
                  e.preventDefault();
                  const at = Math.min(active, hits.length - 1);
                  setActive((at + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
                }
                if (e.key === "Enter" && current) {
                  e.preventDefault();
                  choose(current);
                }
              }}
              className="rounded-lg bg-black/20 p-3 text-sm" />
            {error && <p role="alert" className="text-sm">{error}</p>}
            <p role="status" className="text-xs text-[var(--color-text-2)]">
              {!index ? (error ? "" : "Lecture de ta base…")
                : !query.trim() ? "Flèches pour choisir, Entrée pour ouvrir, Échap pour fermer."
                : hits.length === 0 ? "Aucun résultat." : `${groups.reduce((n, g) => n + g.total, 0)} résultat(s).`}
            </p>
            <div id="search-results" role="listbox" aria-label="Résultats" className="flex min-h-0 flex-col gap-3 overflow-y-auto">
              {groups.map((g) => (
                <div key={g.kind} role="group" aria-label={g.label} className="flex flex-col gap-1">
                  <div aria-hidden className="px-2 text-xs font-semibold uppercase text-[var(--color-text-2)]">
                    {g.label}{g.total > g.hits.length ? ` (${g.hits.length} sur ${g.total}, précise ta recherche)` : ""}
                  </div>
                  {g.hits.map((h) => (
                    <div key={h.key} id={`hit-${h.key}`} role="option" aria-selected={h === current}
                      onClick={() => choose(h)} onMouseMove={() => setActive(hits.indexOf(h))}
                      className={`flex cursor-pointer flex-col gap-1 rounded-lg px-2 py-2 ${h === current ? "bg-white/10" : ""}`}>
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-sm font-medium">{h.title}</span>
                        <State freshness={h.freshness} />
                      </div>
                      {snippets.get(h.key) && <span className="line-clamp-2 text-sm text-[var(--color-text-2)]">{snippets.get(h.key)}</span>}
                      <span className="text-xs text-[var(--color-text-2)]">{h.source} · {date(h.date)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Une source en entier, avec l'extrait cherché surligné. */
function Sheet({ doc, quote, query, back, close, openSkill }: {
  doc: SourceDoc; quote?: string; query: string; back(): void; close(): void; openSkill(id: string): void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const mark = useRef<HTMLElement>(null);
  const range = useMemo(() => locate(doc.text, bareQuote(quote ?? "")) ?? locate(doc.text, query) ?? locate(doc.text, query.trim().split(/\s+/)[0] ?? ""), [doc, quote, query]);
  useEffect(() => {
    first.current?.focus();
    mark.current?.scrollIntoView?.({ block: "center" });
  }, []);
  return (
    <>
      <div className="flex justify-between gap-2">
        <button ref={first} type="button" onClick={back} className="glass-2 rounded-lg px-3 py-1 text-sm">← Résultats</button>
        <button type="button" onClick={close} className="rounded-lg px-3 py-1 text-sm">Fermer</button>
      </div>
      <div tabIndex={0} role="region" aria-label="Fiche de la source" className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        <h2 className="text-base font-semibold">{doc.title}</h2>
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <State freshness={doc.freshness} />
          <span>{doc.domain ?? "Texte importé"} · {date(doc.publishedAt)}</span>
        </p>
        {doc.url && <p className="text-xs break-all text-[var(--color-text-2)] select-all">{doc.url}</p>}
        {doc.skills.length > 0 && (
          <p className="flex flex-wrap gap-2">
            {doc.skills.map((s) => (
              <button key={s.id} type="button" onClick={() => openSkill(s.id)} className="glass-2 rounded-lg px-3 py-1 text-sm">
                Voir la compétence : {s.title}
              </button>
            ))}
          </p>
        )}
        {doc.claims.length > 0 && (
          <ul aria-label="Affirmations de la source" className="flex flex-col gap-2">
            {doc.claims.map((c) => (
              <li key={c.id} className={`flex flex-col gap-1 rounded-lg p-2 text-sm ${c.quote === quote ? "bg-white/10" : "bg-black/20"}`}>
                <State freshness={c.freshness} />
                <span>{c.text}</span>
                {c.replacedBy && <span className="text-[var(--color-text-2)]">Remplacé par : {c.replacedBy}</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm whitespace-pre-wrap">
          {range ? (
            <>
              {doc.text.slice(0, range[0])}
              <mark ref={mark}>{doc.text.slice(...range)}</mark>
              {doc.text.slice(range[1])}
            </>
          ) : doc.text}
        </p>
      </div>
    </>
  );
}
