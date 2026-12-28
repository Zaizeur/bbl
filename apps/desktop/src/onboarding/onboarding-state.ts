import { UserProfile } from "@bbl/contracts";
import { z } from "zod";
import { settingsStore } from "../db/settings-store";

export const OnboardingState = z.object({
  done: z.boolean(),
  /** L'utilisateur a choisi d'essayer sans Claude Code (compétence d'exemple pré-générée). */
  demoMode: z.boolean(),
  profile: UserProfile.nullable(),
});
export type OnboardingState = z.infer<typeof OnboardingState>;

export const INITIAL_ONBOARDING: OnboardingState = { done: false, demoMode: false, profile: null };
const KEY = "bbl.onboarding.v1";

export function loadOnboarding(storage: Pick<Storage, "getItem"> = settingsStore): OnboardingState {
  try {
    const parsed = OnboardingState.safeParse(JSON.parse(storage.getItem(KEY) ?? "null"));
    return parsed.success ? parsed.data : INITIAL_ONBOARDING;
  } catch {
    return INITIAL_ONBOARDING;
  }
}

export function saveOnboarding(s: OnboardingState, storage: Pick<Storage, "setItem"> = settingsStore) {
  storage.setItem(KEY, JSON.stringify(s));
}

export const TOOLS = ["Claude Code", "Claude.ai", "API Claude", "Cursor", "GitHub Copilot", "ChatGPT", "Autre"] as const;
