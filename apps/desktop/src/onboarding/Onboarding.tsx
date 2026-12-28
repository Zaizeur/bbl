import { useEffect, useState } from "react";
import { GlassPanel } from "../ui/GlassPanel";
import type { OnboardingState } from "./onboarding-state";
import { EMPTY_PROFILE, ProfileForm } from "./ProfileForm";

export type ClaudeCheck = () => Promise<{ ready: boolean; detail: string }>;

const STEPS = ["Bienvenue", "Abonnement Claude", "Profil", "Premier import"] as const;
const btn = "rounded-lg px-4 py-2 text-sm";
const primary = `${btn} bg-[var(--color-diode-blue)] font-medium text-[#070a12]`;
const ghost = `${btn} bg-white/5 hover:bg-white/10`;

/** Premier lancement (Spec v2) : bienvenue, Claude Code, profil déclaratif, premier import. */
export function Onboarding({ checkClaude, onDone }: { checkClaude: ClaudeCheck; onDone: (s: OnboardingState) => void }) {
  const [step, setStep] = useState(0);
  const [claude, setClaude] = useState<{ ready: boolean; detail: string } | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [profile, setProfile] = useState(EMPTY_PROFILE);

  const check = () => {
    setClaude(null);
    checkClaude().then(setClaude, () => setClaude({ ready: false, detail: "Impossible de vérifier Claude Code." }));
  };
  useEffect(() => {
    if (step === 1) check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  const next = () => setStep((s) => s + 1);

  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <GlassPanel level={2} className="w-full max-w-2xl" aria-labelledby="onb-title">
        <ol className="mb-6 flex gap-2 text-xs text-[var(--color-text-2)]" aria-label="Étapes">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i === step ? "step" : undefined} className={i === step ? "text-[var(--color-text)]" : ""}>
              {i + 1}. {s}
            </li>
          ))}
        </ol>
        <h1 id="onb-title" className="text-2xl font-semibold">{STEPS[step]}</h1>

        {step === 0 && (
          <div className="mt-4 space-y-3 text-[var(--color-text-2)]">
            <p><strong className="text-[var(--color-text)]">Importe</strong> un article, une vidéo ou un dépôt sur l’IA : BBL en tire les affirmations, avec leurs sources.</p>
            <p><strong className="text-[var(--color-text)]">Apprends</strong> avec un cours écrit depuis tes sources et un quiz exigeant.</p>
            <p><strong className="text-[var(--color-text)]">Pratique</strong> sur un mini-projet vérifié : la compétence s’allume dans ton arbre, et change de couleur quand il faut réviser.</p>
            <div className="pt-2"><button type="button" className={primary} onClick={next}>Commencer</button></div>
          </div>
        )}

        {step === 1 && (
          <div className="mt-4 space-y-3 text-sm">
            <p className="text-[var(--color-text-2)]">
              BBL utilise ton abonnement Claude via Claude Code, installé sur ta machine. BBL ne voit jamais ton mot de passe ni ton jeton.
            </p>
            <p role="status" aria-live="polite">{claude ? claude.detail : "Vérification de Claude Code…"}</p>
            {claude && !claude.ready && (
              <ol className="list-decimal space-y-1 pl-5 text-[var(--color-text-2)]">
                <li>Installe Claude Code en suivant la procédure officielle (docs.claude.com, page « Claude Code »).</li>
                <li>Ouvre un terminal, tape <code className="font-mono">claude</code> et connecte-toi avec ton compte Claude Pro.</li>
                <li>Reviens ici et clique sur « Vérifier à nouveau ».</li>
              </ol>
            )}
            <div className="flex gap-2 pt-2">
              {claude?.ready ? (
                <button type="button" className={primary} onClick={next}>Continuer</button>
              ) : (
                <>
                  <button type="button" className={ghost} onClick={check}>Vérifier à nouveau</button>
                  <button type="button" className={ghost} onClick={() => (setDemoMode(true), next())}>Essayer en mode démo</button>
                </>
              )}
            </div>
          </div>
        )}

        {step === 2 && (
          <ProfileForm profile={profile} submitLabel="Continuer" note="Modifiable à tout moment dans les Réglages." onSubmit={(p) => (setProfile(p), next())} />
        )}

        {step === 3 && (
          <div className="mt-4 space-y-3 text-sm text-[var(--color-text-2)]">
            <p>Colle un lien, un texte ou un PDF dans la boîte de réception. Ta première compétence apparaîtra dans l’arbre.</p>
            {demoMode && <p>En mode démo, un arbre d’exemple est déjà prêt à explorer.</p>}
            <button type="button" className={primary} onClick={() => onDone({ done: true, demoMode, profile })}>Ouvrir BBL</button>
          </div>
        )}
      </GlassPanel>
    </main>
  );
}
