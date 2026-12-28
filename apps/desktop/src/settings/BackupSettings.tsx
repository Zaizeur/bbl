import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";

interface Contents {
  contenus: number;
  competences: number;
  cours: number;
}

/** Commandes de `backup.rs` : les fichiers sont choisis dans une fenêtre du système. */
export interface BackupBackend {
  state: () => Promise<{ dossier: string; message: string | null }>;
  save: () => Promise<string | null>;
  pick: () => Promise<{ fichier: string; sauvegarde: Contents; actuelle: Contents | null } | null>;
  /** Redémarre l'app : ne rend la main qu'en cas d'échec. */
  restore: () => Promise<void>;
}

export const tauriBackup: BackupBackend = {
  state: async () => invoke("sauvegarde_etat"),
  save: async () => invoke("sauvegarde_exporter"),
  pick: async () => invoke("sauvegarde_choisir"),
  restore: async () => invoke("sauvegarde_confirmer"),
};

const button = "rounded-lg bg-white/10 px-3 py-1.5 text-sm hover:bg-white/15 disabled:opacity-50";
const describe = (c: Contents) => `${c.contenus} contenu(s) importé(s), ${c.competences} compétence(s), ${c.cours} cours`;

/** Bandeau après un lancement qui a restauré une base, ou raté une copie de sécurité. */
export function BackupNotice({ backend = tauriBackup }: { backend?: BackupBackend }) {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    backend.state().then((s) => setMessage(s.message), () => {});
  }, [backend]);
  if (!message) return null;
  return (
    <div role="status" className="glass-1 flex flex-wrap items-center gap-3 rounded-xl px-4 py-2 text-sm">
      <span className="mr-auto break-all">{message}</span>
      <button type="button" className={button} onClick={() => setMessage(null)}>Fermer</button>
    </div>
  );
}

/** Réglages › Sauvegarde. */
export function BackupSettings({ backend = tauriBackup }: { backend?: BackupBackend }) {
  const [folder, setFolder] = useState<string | null>(null);
  const [picked, setPicked] = useState<Awaited<ReturnType<BackupBackend["pick"]>>>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    backend.state().then((s) => setFolder(s.dossier), () => {});
  }, [backend]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setStatus("");
    try {
      await action();
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassPanel aria-labelledby="backup-title">
      <h2 id="backup-title" className="text-xl font-semibold">Sauvegarde</h2>
      <p className="mt-1 text-sm text-[var(--color-text-2)]">
        Tes imports, cours, quiz et progrès sont dans une seule base sur ce PC. Enregistre-en une copie sur un autre disque
        pour ne pas tout perdre. Rien n’est envoyé en ligne. Les dossiers de tes mini-projets ne sont pas inclus.
      </p>
      {folder && (
        <p className="mt-1 text-sm break-all text-[var(--color-text-2)]">
          Avant chaque changement de la base, BBL en garde aussi une copie ici : {folder}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className={button} disabled={busy} onClick={() => void run(async () => {
          const file = await backend.save();
          if (file) setStatus(`Sauvegarde enregistrée : ${file}`);
        })}>Sauvegarder</button>
        <button type="button" className={button} disabled={busy} onClick={() => void run(async () => {
          setPicked(null);
          setPicked(await backend.pick());
        })}>Restaurer…</button>
      </div>
      {picked && (
        <div role="alertdialog" aria-label="Confirmer la restauration" className="mt-4 flex flex-col items-start gap-2 text-sm">
          <p className="break-all">Fichier vérifié : {picked.fichier}</p>
          <p>Il contient {describe(picked.sauvegarde)}.</p>
          <p>
            Il remplacera toute ta base actuelle{picked.actuelle ? ` (${describe(picked.actuelle)})` : " (illisible)"}, réglages
            compris. Une copie en est gardée. BBL redémarre, et les tâches en cours sont interrompues.
          </p>
          <div className="flex gap-3">
            <button type="button" className={button} disabled={busy} onClick={() => void run(backend.restore)}>Remplacer et redémarrer</button>
            <button type="button" className={button} disabled={busy} onClick={() => setPicked(null)}>Annuler</button>
          </div>
        </div>
      )}
      <p aria-live="polite" className="mt-3 text-sm break-all">{status}</p>
    </GlassPanel>
  );
}
