import { useEffect, useRef, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import type { Scene } from "./script";
import { VideoPlayer, type VideoPlayerProps } from "./VideoPlayer";
import type { Videos, VideoState } from "./videos";

const badge = "rounded-full border border-white/20 px-2";

/** Change avec la vidéo, ou quand une scène est retirée ou remise. */
const identity = (s: VideoState) => `${s.videoId} ${JSON.stringify(s.scenes)}`;

/** Vidéo de la compétence choisie, au-dessus de son cours : la demander, la regarder, la refaire. */
export function VideoPanel({ videos, skillId, loadSpeaker }: { videos: Videos; skillId: string } & Pick<VideoPlayerProps, "loadSpeaker">) {
  const [state, setState] = useState<VideoState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const live = useRef(true);

  const refresh = async () => {
    try {
      const next = await videos.load(skillId);
      if (!live.current) return;
      // La file prévient souvent : une vidéo inchangée garde ses scènes, sinon la réplique en cours repartirait.
      setState((old) => (next && old && identity(old) === identity(next) ? { ...next, scenes: old.scenes } : next));
      setLoadError(null);
    } catch (e) {
      if (live.current) setLoadError(`Impossible de lire la vidéo : ${String(e)}`);
    }
  };
  // Monté avec key={skillId} : un changement de compétence repart de zéro.
  useEffect(() => {
    live.current = true;
    void refresh();
    const stop = videos.subscribe(() => void refresh());
    return () => {
      live.current = false;
      stop();
    };
  }, [videos]);

  const request = async () => {
    setRequestError(null);
    try {
      await videos.request(skillId);
      await refresh();
    } catch (e) {
      if (live.current) setRequestError(`Impossible de lancer la vidéo : ${String(e)}`);
    }
  };

  const error = requestError ?? loadError;
  if (!state) return error && <p role="alert" className="px-2 text-sm">{error}</p>;
  // Le message « mets le cours à jour » est déjà donné au-dessus.
  if (state.stale) return null;
  const ready = state.videoId !== null && !state.expired;
  const note = ({ support }: Scene) => {
    const ids = support.flatMap((p) => p.claimIds);
    const from = [...new Set([...ids.map((id) => state.claimSources[id]), ...support.map((p) => p.quote && state.sources[p.quote.itemId])].filter(Boolean))];
    return (
      <>
        {ids.some((id) => state.toTest.includes(id)) && <span className={badge}>À tester</span>}
        {from.length > 0 && <span>Source : {from.join(", ")}</span>}
      </>
    );
  };

  return (
    <GlassPanel aria-label="Vidéo" className="flex flex-col gap-4 !p-4">
      <h2 className="text-lg font-semibold">Vidéo explicative</h2>
      {state.pending && <p role="status" className="text-sm">Vidéo en préparation : tu peux lire le cours en attendant.</p>}
      {(error ?? state.notice) && <p role="alert" className="text-sm">{error ?? state.notice}</p>}
      {state.expired && !state.pending && <p className="text-sm">Les sources de cette vidéo ont changé : il en faut une autre.</p>}
      {ready && state.removed > 0 && (
        <p className="text-sm">{state.removed > 1 ? `${state.removed} scènes retirées : leurs sources sont maintenant contestées, obsolètes, écartées ou supprimées.` : "Une scène retirée : sa source est maintenant contestée, obsolète, écartée ou supprimée."}</p>
      )}
      {ready && state.updated > 0 && !state.pending && (
        <p className="text-sm">{state.updated > 1 ? `${state.updated} passages du cours ont été mis à jour` : "Un passage du cours a été mis à jour"} depuis cette vidéo : elle n’en parle pas.</p>
      )}
      {ready && <VideoPlayer key={identity(state)} scenes={state.scenes} note={note} loadSpeaker={loadSpeaker} />}
      {!ready && !state.pending && <p className="text-sm text-[var(--color-text-2)]">Le mécanisme en images et en voix, puis de quoi préparer la pratique, en quelques minutes.</p>}
      <button type="button" disabled={state.pending} onClick={() => void request()} className="glass-2 self-start rounded-lg px-4 py-2 text-sm disabled:opacity-50">
        {state.videoId === null ? "Créer la vidéo" : "Refaire la vidéo"}
      </button>
    </GlassPanel>
  );
}
