import { useEffect, useRef, useState } from "react";
import type { Submission } from "../classer/InboxView";
import { BOOKMARKLET, parseCaptureLink, type LinkSource } from "./link";

export interface CaptureProps {
  submit?(value: string): Promise<Submission>;
  submitImage?(fileName: string, file: Blob): Promise<Submission>;
  submitPdf?(fileName: string, data: Uint8Array): Promise<Submission>;
  /** Liens `bbl://` venus du navigateur. */
  links?: LinkSource;
}

/** Le temps de lire l'annonce la plus longue. */
const NOTICE_MS = 10_000;

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const isPdf = (f: File) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
const supported = (f: File) => IMAGE_TYPES.includes(f.type) || isPdf(f);

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement && Boolean(target.closest("textarea, input, select, [contenteditable]:not([contenteditable='false'])"));

/** Texte d'un glisser-déposer ou d'un collage : le lien d'abord (lignes « # » de text/uri-list ignorées). */
function droppedText(data: DataTransfer): string {
  const link = data.getData("text/uri-list").split(/\r?\n/).find((l) => l && !l.startsWith("#"));
  return (link ?? data.getData("text/plain")).trim();
}

/** Fenêtre modale : Tab et Maj+Tab tournent entre ses champs, sans passer dans l'écran derrière. */
export function keepFocusInside(e: KeyboardEvent, dialog: HTMLElement) {
  const items = dialog.querySelectorAll<HTMLElement>("textarea:not(:disabled), input:not(:disabled), button:not(:disabled)");
  const edge = items[e.shiftKey ? 0 : items.length - 1];
  // Focus retombé sur la page (clic sur un texte, bouton désactivé pendant l'envoi) : on le ramène.
  if (dialog.contains(document.activeElement) && document.activeElement !== edge) return;
  e.preventDefault();
  items[e.shiftKey ? items.length - 1 : 0]?.focus();
}

/**
 * Capture en un geste : Ctrl+I, Ctrl+V hors d'un champ, ou glisser-déposer, depuis n'importe quel écran.
 * Rien n'est enregistré ni analysé avant « Importer » ; le presse-papiers n'est lu qu'au collage.
 */
export function Capture({ submit, submitImage, submitPdf, links }: CaptureProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  // Les liens reçus du navigateur restent à part : chacun est un import, jamais mêlé au texte saisi.
  const [received, setReceived] = useState<string[]>([]);
  const arrived = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  /** Vrai pour l'annonce d'un import réussi : un échec, lui, reste affiché même fenêtre fermée. */
  const [fades, setFades] = useState(false);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  /** Élément qui avait le focus avant la fenêtre : il le retrouve à la fermeture. */
  const opener = useRef<HTMLElement | null>(null);
  const ready = Boolean(submit);

  const remember = () => {
    const current = document.activeElement;
    if (current instanceof HTMLElement && current !== document.body && !current.closest("[role=dialog]")) opener.current = current;
  };

  /** Ajoute à la saisie en cours, sans rien écraser. */
  const add = (more: string, added: File[]) => {
    // Une autre fenêtre (la recherche) est ouverte : ni Ctrl+I, ni collage, ni dépôt ne s'empilent dessus.
    if (!dialog.current && document.querySelector('[aria-modal="true"]')) return;
    remember();
    setOpen(true);
    // Pendant un envoi, la saisie est sur le point d'être vidée : on n'y ajoute rien (la source reste disponible).
    if (sending.current) {
      if (more || added.length) setMessage("Import en cours : recommence dans un instant.");
      return;
    }
    const kept = added.filter(supported);
    setMessage(kept.length < added.length ? "Seuls les images (PNG, JPEG, WebP, GIF) et les PDF sont pris en charge." : null);
    if (more) setText((t) => (t.trim() ? `${t.trimEnd()}\n${more}` : more));
    if (kept.length) setFiles((f) => [...f, ...kept]);
  };

  useEffect(() => {
    // Un glisser parti de la page elle-même (texte sélectionné) n'est pas une capture.
    let internal = false;
    const onDragStart = () => void (internal = true);
    const onDragEnd = () => void (internal = false);
    const onKey = (e: KeyboardEvent) => {
      // Sur `window` et non sur la fenêtre : la touche arrive même quand le focus n'y est plus.
      if (e.key === "Tab" && dialog.current) keepFocusInside(e, dialog.current);
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "i") {
        e.preventDefault();
        add("", []);
        field.current?.focus();
      }
    };
    // Sur `window` : un écran qui traite déjà le collage (Boîte de réception) passe avant et l'emporte.
    const onPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data || e.defaultPrevented || isEditable(e.target)) return;
      const pasted = data.getData("text/plain").trim();
      const images = pasted ? [] : [...data.files];
      if (!pasted && images.length === 0) return;
      e.preventDefault();
      add(pasted, images);
    };
    const relevant = (e: DragEvent) => {
      const types = [...(e.dataTransfer?.types ?? [])];
      if (types.includes("Files")) return true;
      return !internal && !isEditable(e.target) && (types.includes("text/uri-list") || types.includes("text/plain"));
    };
    const onDragOver = (e: DragEvent) => {
      // Sans cela, déposer un fichier ferait quitter l'app pour l'afficher.
      if (relevant(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!relevant(e)) return;
      e.preventDefault();
      const data = e.dataTransfer!;
      const dropped = [...data.files];
      const value = dropped.length ? "" : droppedText(data);
      if (value || dropped.length) add(value, dropped);
    };
    const listeners = [["dragstart", onDragStart], ["dragend", onDragEnd], ["keydown", onKey], ["paste", onPaste], ["dragover", onDragOver], ["drop", onDrop]] as [string, EventListener][];
    for (const [type, l] of listeners) window.addEventListener(type, l);
    return () => {
      for (const [type, l] of listeners) window.removeEventListener(type, l);
    };
  }, []);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    links?.((link) => {
      const url = parseCaptureLink(link);
      if (!url || gone) return;
      remember();
      setOpen(true);
      if (sending.current) arrived.current = true;
      // Le même lien reçu deux fois ne compte qu'une fois.
      setReceived((r) => (r.includes(url) ? r : [...r, url]));
      setMessage("Lien reçu du navigateur : vérifie-le, puis « Importer ».");
    }).then(
      (off) => (gone ? off() : void (stop = off)),
      () => {},
    );
    return () => {
      gone = true;
      stop?.();
    };
  }, []);

  useEffect(() => {
    if (open) return field.current?.focus();
    // Le bouton « Capturer » est recréé à la fermeture : on retombe sur lui si l'ancien élément n'existe plus.
    if (!opener.current) return;
    (opener.current.isConnected ? opener.current : trigger.current)?.focus();
    opener.current = null;
  }, [open]);

  // L'annonce d'un import s'efface seule : sinon elle reste sur tous les écrans, par-dessus le lecteur vidéo.
  useEffect(() => {
    if (open || !message || !fades) return;
    const timer = setTimeout(() => setMessage(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [open, message, fades]);

  const cancel = () => {
    setOpen(false);
    setText("");
    setFiles([]);
    setReceived([]);
    setMessage(null);
  };

  const empty = !text.trim() && files.length === 0 && received.length === 0;

  const send = async () => {
    if (!ready || sending.current || empty) return;
    sending.current = true;
    arrived.current = false;
    setBusy(true);
    // Ce qui est accepté quitte la fenêtre ; le reste y reste pour réessayer.
    let done = "";
    let failed: string | null = null;
    const attempt = async (action: () => Promise<Submission>) => {
      const result = await action().catch((err: unknown) => ({ message: err instanceof Error ? err.message : String(err), accepted: false }));
      if (result.accepted) done = result.message;
      else failed ??= result.message;
      return result.accepted;
    };
    const value = text.trim();
    if (value && (await attempt(() => submit!(value)))) setText("");
    for (const url of received) {
      if (await attempt(() => submit!(url))) setReceived((r) => r.filter((other) => other !== url));
    }
    for (const file of files) {
      const ok = await attempt(async () => {
        const name = file.name || "Image collée";
        if (isPdf(file)) return submitPdf!(name, new Uint8Array(await file.arrayBuffer()));
        return submitImage!(name, file);
      });
      if (ok) setFiles((f) => f.filter((other) => other !== file));
    }
    sending.current = false;
    setBusy(false);
    setMessage(failed ?? (arrived.current ? "Un lien est arrivé pendant l'envoi : importe-le aussi." : done));
    const finished = failed === null && !arrived.current;
    setFades(finished);
    if (finished) setOpen(false);
  };

  if (!open) {
    return (
      <div className="fixed right-4 bottom-4 flex max-w-md flex-col items-end gap-2">
        {message && <p role="status" className="glass-2 rounded-lg px-3 py-2 text-sm">{message}</p>}
        <button ref={trigger} type="button" aria-keyshortcuts="Control+I" onClick={() => add("", [])} className="glass-2 rounded-full px-4 py-2 text-sm">
          Capturer (Ctrl+I)
        </button>
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--veil)] p-4 pt-24">
      <div role="dialog" aria-modal="true" aria-labelledby="capture-title" className="w-full max-w-xl" ref={dialog}>
      <form className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[var(--color-bg-1)] p-6"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        onKeyDown={(e) => {
          // Échap ferme en gardant la saisie ; « Annuler » l'efface.
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void send();
          }
        }}>
        <h2 id="capture-title" className="text-base font-semibold">Capturer</h2>
        <label htmlFor="capture-input" className="text-sm">Lien ou texte (tu peux aussi coller une capture ici)</label>
        <textarea id="capture-input" ref={field} rows={5} value={text} disabled={busy} onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const images = [...e.clipboardData.files];
            if (e.clipboardData.getData("text/plain") || images.length === 0) return;
            e.preventDefault();
            add("", images);
          }}
          className="rounded-lg bg-black/20 p-3 text-sm" />
        {received.length > 0 && (
          <ul aria-label="Liens reçus" className="flex flex-col gap-1">
            {received.map((url) => (
              <li key={url} className="flex items-center justify-between gap-3 text-sm">
                <span className="break-all">{url}</span>
                <button type="button" disabled={busy} onClick={() => setReceived((r) => r.filter((other) => other !== url))}
                  aria-label={`Retirer : ${url}`} className="rounded-lg px-2 py-1">Retirer</button>
              </li>
            ))}
          </ul>
        )}
        {files.length > 0 && (
          <ul aria-label="Fichiers à importer" className="flex flex-col gap-1">
            {files.map((file, i) => (
              <li key={i} className="flex items-center justify-between gap-3 text-sm">
                <span>{file.name || "Image collée"}</span>
                <button type="button" disabled={busy} onClick={() => setFiles((f) => f.filter((other) => other !== file))}
                  aria-label={`Retirer : ${file.name || "Image collée"}`} className="rounded-lg px-2 py-1">Retirer</button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-[var(--color-text-2)]">
          Rien n'est envoyé avant « Importer ». L'analyse utilise ensuite ton abonnement Claude.
        </p>
        {message && <p role="alert" className="text-sm">{message}</p>}
        {!ready && <p role="status" className="text-sm">La base locale n'est pas encore ouverte.</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={busy || !ready || empty} className="glass-2 rounded-lg px-4 py-2 text-sm disabled:opacity-50">
            Importer
          </button>
          <button type="button" disabled={busy} onClick={cancel} className="rounded-lg px-4 py-2 text-sm">Annuler</button>
        </div>
      </form>
      </div>
    </div>
  );
}

/** Réglages : le favori à créer dans le navigateur. */
export function CaptureBookmark() {
  return (
    <section aria-labelledby="bookmark-title" className="glass-1 flex flex-col gap-2 rounded-2xl p-6">
      <h2 id="bookmark-title" className="text-base font-semibold">Envoyer une page depuis ton navigateur</h2>
      <label htmlFor="bookmarklet" className="text-sm">
        Crée un favori et colle cette ligne à la place de son adresse. Un clic dessus ouvre BBL avec la page en cours ; rien n'est importé sans ton accord.
      </label>
      <input id="bookmarklet" readOnly value={BOOKMARKLET} onFocus={(e) => e.target.select()} className="rounded-lg bg-black/20 p-3 font-mono text-xs" />
    </section>
  );
}
