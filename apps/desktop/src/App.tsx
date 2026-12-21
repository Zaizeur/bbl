import { AgentSettingsView } from "./settings/AgentSettingsView";
import { AppShell } from "./shell/AppShell";

export function App() {
  return <AppShell render={(id) => (id === "settings" ? <AgentSettingsView /> : undefined)} />;
}
