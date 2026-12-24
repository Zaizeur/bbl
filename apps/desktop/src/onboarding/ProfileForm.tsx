import type { UserProfile } from "@bbl/contracts";
import { TYPOLOGIES, type Typology } from "@bbl/demo";
import { useState } from "react";
import { TOOLS } from "./onboarding-state";

const LEVELS: { id: UserProfile["level"]; label: string }[] = [
  { id: "beginner", label: "Débutant" },
  { id: "intermediate", label: "Intermédiaire" },
  { id: "advanced", label: "Avancé" },
];

export const EMPTY_PROFILE: UserProfile = { typologies: [], level: "beginner", tools: [], goal: null, language: "fr" };

export interface ProfileFormProps {
  profile: UserProfile;
  submitLabel: string;
  onSubmit(profile: UserProfile): void;
}

/** Profil déclaratif, au premier lancement puis dans les Réglages. */
export function ProfileForm({ profile: initial, submitLabel, onSubmit }: ProfileFormProps) {
  const [profile, setProfile] = useState(initial);
  const toggle = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <form className="mt-4 space-y-4 text-sm" onSubmit={(e) => (e.preventDefault(), onSubmit(profile))}>
      <fieldset>
        <legend className="mb-2 text-[var(--color-text-2)]">Ce qui t’intéresse</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(TYPOLOGIES) as Typology[]).map((t) => (
            <label key={t} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-1.5" style={{ boxShadow: `inset 0 0 0 1px ${TYPOLOGIES[t].color}55` }}>
              <input type="checkbox" checked={profile.typologies.includes(t)} onChange={() => setProfile({ ...profile, typologies: toggle(profile.typologies, t) })} />
              {TYPOLOGIES[t].label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-[var(--color-text-2)]">Ton niveau</legend>
        <div className="flex gap-2">
          {LEVELS.map((l) => (
            <label key={l.id} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-1.5">
              <input type="radio" name="level" checked={profile.level === l.id} onChange={() => setProfile({ ...profile, level: l.id })} />
              {l.label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-[var(--color-text-2)]">Les outils que tu utilises</legend>
        <div className="flex flex-wrap gap-2">
          {TOOLS.map((t) => (
            <label key={t} className="flex items-center gap-2 rounded-lg bg-white/5 px-3 py-1.5">
              <input type="checkbox" checked={profile.tools.includes(t)} onChange={() => setProfile({ ...profile, tools: toggle(profile.tools, t) })} />
              {t}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="mb-2 block text-[var(--color-text-2)]">Ton objectif, en une phrase</span>
        <input className="w-full rounded-lg border border-white/10 bg-[var(--veil)] px-3 py-2" value={profile.goal ?? ""}
          onChange={(e) => setProfile({ ...profile, goal: e.target.value || null })} placeholder="Ex. : automatiser mes revues de code avec des agents" />
      </label>
      <p className="text-xs text-[var(--color-text-2)]">Modifiable à tout moment dans les Réglages.</p>
      <button type="submit" className="rounded-lg bg-[var(--color-diode-blue)] px-4 py-2 text-sm font-medium text-[#070a12] disabled:opacity-50" disabled={profile.typologies.length === 0}>{submitLabel}</button>
    </form>
  );
}
