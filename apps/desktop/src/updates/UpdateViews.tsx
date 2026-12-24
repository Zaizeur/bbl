import { useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import type { Updates } from "./updates";

const button = "rounded-lg bg-white/10 px-3 py-1.5 text-sm hover:bg-white/15";
const progress = (percent: number | null) => `Téléchargement de la mise à jour…${percent === null ? "" : ` ${percent} %`}`;

/** Bandeau discret, affiché sur tous les écrans quand une version attend. */
export function UpdateNotice({ updates }: { updates: Updates }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const { status, install } = updates;
  if (status.kind === "installing") {
    return <p role="status" className="glass-1 rounded-xl px-4 py-2 text-sm">{progress(status.percent)}</p>;
  }
  if (status.kind === "error" && status.retry && status.retry !== dismissed) {
    const version = status.retry;
    return (
      <div role="alert" className="glass-1 flex flex-wrap items-center gap-3 rounded-xl px-4 py-2 text-sm">
        <span className="mr-auto">{status.message}</span>
        <button type="button" className={button} onClick={() => void install()}>Réessayer</button>
        <button type="button" className="text-[var(--color-text-2)] hover:underline" onClick={() => setDismissed(version)}>Plus tard</button>
      </div>
    );
  }
  if (status.kind !== "available" || status.version === dismissed) return null;
  return (
    <div role="status" className="glass-1 flex flex-wrap items-center gap-3 rounded-xl px-4 py-2 text-sm">
      <span className="mr-auto">BBL {status.version} est disponible. L’app se fermera puis se rouvrira.</span>
      <button type="button" className={button} onClick={() => void install()}>Mettre à jour</button>
      <button type="button" className="text-[var(--color-text-2)] hover:underline" onClick={() => setDismissed(status.version)}>Plus tard</button>
    </div>
  );
}

/** Réglages › Mises à jour. */
export function UpdateSettings({ updates }: { updates: Updates }) {
  const { configured, version, status, auto, setAuto, checkNow, install } = updates;
  return (
    <GlassPanel aria-labelledby="updates-title">
      <h2 id="updates-title" className="text-xl font-semibold">Mises à jour</h2>
      <p className="mt-1 text-sm text-[var(--color-text-2)]">
        {version ? `Version installée : ${version}. ` : ""}
        Vérifier contacte GitHub pour lire le numéro de la dernière version ; rien de tes données n’est envoyé. Tes imports et
        réglages sont conservés.
      </p>
      {!configured ? (
        <p className="mt-3 text-sm">Les mises à jour automatiques ne sont pas activées dans cette version.</p>
      ) : (
        <div className="mt-4 flex flex-col items-start gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            Vérifier à l’ouverture de l’app
          </label>
          <button type="button" className={button} disabled={status.kind === "checking" || status.kind === "installing"} onClick={() => void checkNow()}>
            Vérifier maintenant
          </button>
          <p aria-live="polite">
            {status.kind === "checking" && "Vérification…"}
            {status.kind === "upToDate" && "BBL est à jour."}
            {status.kind === "available" && `BBL ${status.version} est disponible.`}
            {status.kind === "installing" && progress(status.percent)}
            {status.kind === "error" && status.message}
          </p>
          {status.kind === "available" && (
            <button type="button" className={button} onClick={() => void install()}>Installer {status.version}</button>
          )}
        </div>
      )}
    </GlassPanel>
  );
}
