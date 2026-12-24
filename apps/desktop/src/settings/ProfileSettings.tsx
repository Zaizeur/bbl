import type { UserProfile } from "@bbl/contracts";
import { useState } from "react";
import { EMPTY_PROFILE, ProfileForm } from "../onboarding/ProfileForm";
import { GlassPanel } from "../ui/GlassPanel";

/** Réglages › Profil : ce que lisent l'Extracteur, l'Auteur et le Concepteur. */
export function ProfileSettings({ profile, save }: { profile: UserProfile | null; save(profile: UserProfile): Promise<void> }) {
  const [message, setMessage] = useState<string | null>(null);
  return (
    <GlassPanel aria-labelledby="profile-title">
      <h2 id="profile-title" className="text-xl font-semibold">Ton profil</h2>
      <p className="mt-1 text-sm text-[var(--color-text-2)]">Il sert aux prochaines analyses, aux prochains cours et aux prochains projets. Rien de déjà écrit ne change.</p>
      <ProfileForm profile={profile ?? EMPTY_PROFILE} submitLabel="Enregistrer"
        onSubmit={(p) => void save(p).then(() => setMessage("Profil enregistré."), (e: unknown) => setMessage(`Profil non enregistré : ${String(e)}`))} />
      {message && <p role="status" className="mt-3 text-sm">{message}</p>}
    </GlassPanel>
  );
}
