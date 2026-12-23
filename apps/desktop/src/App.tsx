import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { ClaudeCodeProvider } from "./llm/claude-code-provider";
import { Onboarding, type ClaudeCheck } from "./onboarding/Onboarding";
import { loadOnboarding, saveOnboarding } from "./onboarding/onboarding-state";
import { AgentSettingsView } from "./settings/AgentSettingsView";
import { AppShell } from "./shell/AppShell";

// Les traces seront écrites en base quand la couche SQLite de l'app sera branchée.
const defaultCheck: ClaudeCheck = () => new ClaudeCodeProvider(invoke as never, { record: () => {} }).status();

export function App({ checkClaude = defaultCheck }: { checkClaude?: ClaudeCheck }) {
  const [onboarding, setOnboarding] = useState(loadOnboarding);
  if (!onboarding.done) {
    return (
      <Onboarding
        checkClaude={checkClaude}
        onDone={(s) => {
          saveOnboarding(s);
          setOnboarding(s);
        }}
      />
    );
  }
  return <AppShell render={(id) => (id === "settings" ? <AgentSettingsView /> : undefined)} />;
}
