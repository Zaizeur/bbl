import { beatMs } from "./script";

/** Lit une réplique, puis appelle `onEnd`. Rend de quoi l'interrompre ; `onEnd` n'est alors jamais appelé. */
export interface Speaker {
  speak(text: string, rate: number, onEnd: () => void): () => void;
}

/** Sans voix : la réplique reste affichée le temps de la lire. */
export const silentSpeaker: Speaker = {
  speak(text, rate, onEnd) {
    const timer = setTimeout(onEnd, beatMs(text) / rate);
    return () => clearTimeout(timer);
  },
};

/**
 * Voix française installée sur la machine, « fr-FR » d'abord.
 * Une voix en ligne enverrait le texte du cours à un service : elle est écartée.
 */
export function pickVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const lang = (v: SpeechSynthesisVoice) => v.lang.replace("_", "-").toLowerCase();
  const french = voices.filter((v) => v.localService && /^fr(-|$)/.test(lang(v)));
  return french.find((v) => lang(v) === "fr-fr") ?? french[0] ?? null;
}

/** La liste des voix arrive parfois après l'ouverture de la page. */
const VOICES_WAIT_MS = 1500;
export function findVoice(synth: SpeechSynthesis | undefined = globalThis.speechSynthesis): Promise<SpeechSynthesisVoice | null> {
  if (!synth) return Promise.resolve(null);
  return new Promise((resolve) => {
    const settle = (voice: SpeechSynthesisVoice | null) => {
      clearTimeout(timer);
      synth.removeEventListener("voiceschanged", check);
      resolve(voice);
    };
    const check = () => {
      const voice = pickVoice(synth.getVoices());
      if (voice) settle(voice);
    };
    const timer = setTimeout(() => settle(null), VOICES_WAIT_MS);
    synth.addEventListener("voiceschanged", check);
    check();
  });
}

const WATCH_MS = 1000;

/** Voix du système. Si elle tombe en panne, la réplique continue en silence : la vidéo ne se bloque jamais. */
export function systemSpeaker(voice: SpeechSynthesisVoice, synth: SpeechSynthesis = globalThis.speechSynthesis): Speaker {
  return {
    speak(text, rate, onEnd) {
      let live = true;
      let stopSilent = () => {};
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = rate;
      const finish = (next: () => void) => {
        if (!live) return;
        live = false;
        clearInterval(watch);
        next();
      };
      const fallBack = () => finish(() => {
        stopSilent = silentSpeaker.speak(text, rate, onEnd);
      });
      utterance.onend = () => finish(onEnd);
      utterance.onerror = fallBack;
      // Chromium oublie parfois l'événement de fin : deux contrôles de suite sans parole valent une fin.
      let idle = 0;
      let heard = false;
      const watch = setInterval(() => {
        heard ||= synth.speaking;
        idle = synth.speaking || synth.pending ? 0 : idle + 1;
        if (idle >= 2) (heard ? () => finish(onEnd) : fallBack)();
      }, WATCH_MS);
      synth.cancel();
      synth.speak(utterance);
      return () => {
        stopSilent();
        finish(() => synth.cancel());
      };
    },
  };
}
