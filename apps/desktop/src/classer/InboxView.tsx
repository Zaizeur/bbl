import { MAX_AUTO_PARTS, type Conflict } from "@bbl/import";
import { useEffect, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import { ArbitrationPanel, type ArbitrationPanelProps } from "./ArbitrationPanel";
import type { InboxRow } from "./classer";
import type { Trust } from "./runtime";

const STATUS: Record<string, string> = {
  pending: "En attente d'analyse",
  classified: "Analysé",
  duplicate: "Doublon",
  error: "Rien d'exploitable",
  unreachable: "Page injoignable",
  reading: "Image en attente de lecture",
  unreadable: "Lecture de l'image en échec",
};

export interface Submission {
  message: string;
  /** Faux si rien n'a été enregistré : la saisie est alors gardée. */
  accepted: boolean;
}

export interface InboxViewProps {
  load(): Promise<InboxRow[]>;
  /** Lien ou texte collé. */
  submit(value: string): Promise<Submission>;
  submitPdf?(fileName: string, data: Uint8Array): Promise<Submission>;
  submitImage?(fileName: string, file: Blob): Promise<Submission>;
  notice?(): string | null;
  /** Relance un lien abandonné ou une analyse en échec. */
  retry?(id: string): Promise<void>;
  /** Lit la suite d'un contenu long. */
  readMore?(id: string): Promise<void>;
  /** Relit une page déjà importée. */
  refreshPage?(url: string): Promise<Submission>;
  /** Supprime un contenu ou un lien abandonné, après confirmation. */
  remove?(id: string): Promise<void>;
  /** Juge la source d'un contenu fiable, ou revient sur ce choix. */
  trust?: Pick<Trust, "add" | "remove">;
  /** Contenus analysés hors de l'arbre : leur nombre, puis leur rattrapage. */
  unattached?(): Promise<number>;
  attach?(): Promise<void>;
  /** File « À arbitrer ». */
  conflicts?(): Promise<Conflict[]>;
  arbitrate?: ArbitrationPanelProps["arbitrate"];
  web?: ArbitrationPanelProps["web"];
  /** Prévient quand l'analyse en arrière-plan avance. */
  subscribe?(listener: () => void): () => void;
}

/** Boîte de réception minimale : coller un lien ou un texte, voir où en sont les imports. */
export function InboxView({ load, submit, submitPdf, submitImage, notice, subscribe, conflicts, arbitrate, web, retry, refreshPage, remove, unattached, attach, trust, readMore }: InboxViewProps) {
  const [rows, setRows] = useState<InboxRow[]>([]);
  const [value, setValue] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Conflict[]>([]);
  const [orphans, setOrphans] = useState(0);
  const refresh = () =>
    Promise.all([load().then(setRows), conflicts?.().then(setOpen), unattached?.().then(setOrphans)]).catch(() => setMessage("Impossible de lire la base locale."));
  const [alert, setAlert] = useState<string | null>(notice?.() ?? null);
  useEffect(() => {
    void refresh();
    return subscribe?.(() => {
      setAlert(notice?.() ?? null);
      void refresh();
    });
  }, []);
  const send = async (action: () => Promise<Submission>) => {
    setBusy(true);
    const result = await action().catch((err: unknown) => ({ message: String(err), accepted: false }));
    setMessage(result.message);
    setBusy(false);
    await refresh();
    return result.accepted;
  };

  /** Une image par contenu, dans l'ordre choisi ; le message est celui de la dernière, ou du premier échec. */
  const sendImages = (files: File[]) =>
    send(async () => {
      let last: Submission = { message: "", accepted: true };
      for (const file of files) {
        const result = await submitImage!(file.name || "Image collée", file);
        if (last.accepted) last = result;
      }
      return last;
    });

  // Ctrl+V d'une capture (ShareX la met dans le presse-papiers) ; un texte collé garde son comportement.
  useEffect(() => {
    if (!submitImage) return;
    const onPaste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      // La fenêtre « Capturer » ouverte garde le collage : rien ne part sans « Importer ».
      if (!data || e.defaultPrevented || document.querySelector('[aria-modal="true"]') || data.getData("text/plain")) return;
      const files = [...data.files].filter((f) => f.type.startsWith("image/"));
      if (files.length === 0) return;
      e.preventDefault();
      void sendImages(files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [submitImage]);

  const [threadFor, setThreadFor] = useState<string | null>(null);
  const [thread, setThread] = useState("");

  const [removing, setRemoving] = useState<string | null>(null);
  const erase = async (id: string) => {
    setBusy(true);
    setMessage(await remove!(id).then(() => "Supprimé.", (err: unknown) => (err instanceof Error ? err.message : String(err))));
    setRemoving(null);
    setBusy(false);
    await refresh();
  };

  const choose = (source: { key: string; trusted: boolean }) => send(async () => {
    const moved = source.trusted ? await trust!.remove(source.key) : await trust!.add(source.key, source.key);
    return { message: reclassifiedMessage(moved ?? 0), accepted: true };
  });

  const relaunch = async (id: string) => {
    setMessage(await retry!(id).then(() => "Relancé.", (err: unknown) => String(err)));
    await refresh();
  };

  return (
    <div className="flex flex-col gap-4">
      <GlassPanel>
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!value.trim()) return;
            if (await send(() => submit(value.trim()))) setValue("");
          }}
        >
          <label htmlFor="import-input" className="text-sm font-medium">Importer un lien ou un texte</label>
          <textarea id="import-input" rows={3} value={value} onChange={(e) => setValue(e.target.value)}
            className="rounded-lg bg-black/20 p-3 text-sm" placeholder="Un lien (article, dépôt GitHub, post X), un texte, un lien YouTube suivi de la transcription, ou un lien Thread Reader suivi du fil" />
          <button type="submit" disabled={busy || !value.trim()} className="self-start rounded-lg px-4 py-2 glass-2 disabled:opacity-50">
            Importer
          </button>
          {submitPdf && (
            <label className="text-sm">
              Ou choisis un PDF
              <input type="file" accept="application/pdf" disabled={busy} className="ml-3 text-sm"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) await send(async () => submitPdf(file.name, new Uint8Array(await file.arrayBuffer())));
                }} />
            </label>
          )}
          {submitImage && (
            <label className="text-sm">
              Ou choisis des images (ou colle une capture avec Ctrl+V)
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple disabled={busy} className="ml-3 text-sm"
                onChange={async (e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (files.length) await sendImages(files);
                }} />
            </label>
          )}
          {message && <p role="status" className="text-sm">{message}</p>}
          {alert && <p role="alert" className="text-sm">{alert}</p>}
        </form>
      </GlassPanel>
      {arbitrate && <ArbitrationPanel conflicts={open} arbitrate={arbitrate} onChange={refresh} web={web} />}
      {orphans > 0 && attach && (
        <GlassPanel aria-label="Contenus hors de l'arbre">
          <p className="mb-2 text-sm">
            {orphans > 1 ? `${orphans} contenus analysés ne sont rattachés` : "1 contenu analysé n'est rattaché"} à aucune compétence.
          </p>
          <button type="button" className="rounded-lg px-4 py-2 text-sm glass-2"
            onClick={() => void attach().then(refresh, (err: unknown) => setMessage(String(err)))}>
            Rattacher ({orphans} {orphans > 1 ? "analyses" : "analyse"} Claude)
          </button>
        </GlassPanel>
      )}
      <GlassPanel>
        <h2 className="mb-3 text-base font-semibold">Derniers imports</h2>
        {rows.length === 0 ? <p className="text-sm opacity-70">Aucun import pour l'instant.</p> : (
          <ul className="flex flex-col gap-3">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-col gap-1">
                <span className="font-medium">{r.title}</span>
                <span className="text-xs opacity-80">
                  {r.retry && r.status !== "unreachable" && r.status !== "unreadable" ? "Analyse en échec" : STATUS[r.status] ?? r.status}{r.score !== null ? ` · pertinence ${Math.round(r.score * 100)} %` : ""}
                </span>
                {r.skill && <span className="text-sm">Compétence : {r.skill}</span>}
                {r.summary && <span className="text-sm">{r.summary}</span>}
                {r.why && <span className="text-sm opacity-80">Pourquoi ça te concerne : {r.why}</span>}
                {r.reading && <span className="text-sm">{readingLabel(r)}</span>}
                {r.reading && r.reading.left > 0 && !r.reading.busy && !r.retry && r.status === "classified" && readMore && (
                  <button type="button" disabled={busy} aria-label={`Lire la suite : ${r.title}`} className="self-start rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50"
                    onClick={() => void send(() => readMore(r.id).then(() => ({ message: "Lecture de la suite en file.", accepted: true })))}>
                    Lire la suite ({moreCalls(r.reading.left)})
                  </button>
                )}
                {r.threadUrl && threadFor !== r.id && (
                  <button type="button" onClick={() => { setThreadFor(r.id); setThread(""); }} aria-label={`Coller le fil complet : ${r.title}`}
                    className="self-start rounded-lg px-3 py-1 text-sm glass-2">
                    Coller le fil complet
                  </button>
                )}
                {r.threadUrl && threadFor === r.id && (
                  <form className="flex flex-col gap-2" onSubmit={async (e) => {
                    e.preventDefault();
                    if (thread.trim() && await send(() => submit(`${r.threadUrl}\n${thread.trim()}`))) setThreadFor(null);
                  }}>
                    <label htmlFor={`thread-${r.id}`} className="text-sm">
                      Un lien X ne donne qu'un post. S'il fait partie d'un fil, colle ici tout le fil, ce post compris : il le remplacera. Tu peux le copier depuis Thread Reader.
                    </label>
                    <textarea id={`thread-${r.id}`} rows={6} value={thread} onChange={(e) => setThread(e.target.value)}
                      className="rounded-lg bg-black/20 p-3 text-sm" />
                    <div className="flex gap-2">
                      <button type="submit" disabled={busy || !thread.trim()} className="rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">Remplacer le post</button>
                      <button type="button" onClick={() => setThreadFor(null)} className="rounded-lg px-3 py-1 text-sm">Annuler</button>
                    </div>
                  </form>
                )}
                {r.source && trust && (
                  <button type="button" disabled={busy} onClick={() => void choose(r.source!)}
                    aria-label={`${r.source.trusted ? "Ne plus juger fiable" : "Juger fiable"} ${r.source.key} : ${r.title}`}
                    className="self-start rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">
                    {r.source.trusted ? `Ne plus juger ${r.source.key} fiable` : `Je juge ${r.source.key} fiable`}
                  </button>
                )}
                {r.pageUrl && refreshPage && (
                  <button type="button" disabled={busy} onClick={() => void send(() => refreshPage(r.pageUrl!))}
                    aria-label={`Vérifier les changements : ${r.title}`} className="self-start rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">
                    Vérifier les changements
                  </button>
                )}
                {r.retry && retry && (
                  <button type="button" onClick={() => void relaunch(r.id)} aria-label={`Relancer : ${r.title}`}
                    className="self-start rounded-lg px-3 py-1 text-sm glass-2">
                    Relancer
                  </button>
                )}
                {remove && removing !== r.id && (
                  <button type="button" onClick={() => setRemoving(r.id)} aria-label={`Supprimer : ${r.title}`}
                    className="self-start rounded-lg px-3 py-1 text-sm glass-2">
                    Supprimer
                  </button>
                )}
                {remove && removing === r.id && (
                  <div role="alertdialog" aria-label="Confirmation" className="flex flex-col gap-2 text-sm">
                    <p>
                      {r.status === "unreachable"
                        ? "Ce lien sera retiré de la liste."
                        : r.status === "reading" || r.status === "unreadable"
                        ? "Cette image sera retirée de la liste."
                        : "Ce contenu et les affirmations qui en viennent seront supprimés, ainsi que les compétences qu’il laisse vides et sans progression."}
                      {" "}Cette action ne s’annule pas.
                    </p>
                    <div className="flex gap-2">
                      <button type="button" disabled={busy} onClick={() => void erase(r.id)} className="rounded-lg px-3 py-1 text-sm glass-2 disabled:opacity-50">Confirmer</button>
                      <button type="button" disabled={busy} onClick={() => setRemoving(null)} className="rounded-lg px-3 py-1 text-sm">Annuler</button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </GlassPanel>
    </div>
  );
}

const moreCalls = (left: number) => {
  const n = Math.min(left, MAX_AUTO_PARTS);
  return `${n} ${n > 1 ? "analyses" : "analyse"} Claude`;
};

/** Contenu long : avancement, ou ce qui n'a pas été lu. */
function readingLabel({ status, reading }: InboxRow): string {
  const { done, planned, percent, left, from, busy } = reading!;
  if (status === "pending" || busy) return left > 0 ? `Contenu long : ${done} ${done > 1 ? "parties lues" : "partie lue"}${status === "pending" ? ` sur ${planned}` : ""}.` : "Contenu long, lu en entier.";
  if (left === 0) return "Contenu long, lu en entier.";
  return `Lu à ${percent} %. Le reste n'a pas été analysé${from ? `, à partir de : « ${from}… »` : ""}.`;
}

/** Ce qu'un changement de source fiable a fait aux contenus déjà importés. */
export const reclassifiedMessage = (moved: number) =>
  moved === 0 ? "Choix enregistré." : `Choix enregistré : ${moved} contenu${moved > 1 ? "s" : ""} reclassé${moved > 1 ? "s" : ""}.`;

/** Message affiché après une soumission (lien mis en file ou résultat d'un import de texte). */
export function submitMessage(kind: "queued" | "image" | "imported" | "replaced" | "unchanged" | "duplicate" | "already_imported" | "unsupported" | "error", detail?: string): string {
  switch (kind) {
    case "image": return "Image ajoutée : Claude va en lire le texte, puis l'analyser.";
    case "queued": return "Lien ajouté : il sera téléchargé puis analysé.";
    case "imported": return "Importé : l'analyse est en file.";
    case "replaced": return "Le fil remplace le post : l'analyse repart.";
    case "unchanged": return "La page n'a pas changé.";
    case "duplicate": return "Déjà connu sous une autre adresse : marqué comme doublon.";
    case "already_imported": return "Ce contenu est déjà dans ta bibliothèque.";
    default: return detail ?? "Import impossible.";
  }
}
