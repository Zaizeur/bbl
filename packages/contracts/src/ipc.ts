import type { AgentId, LlmRoute, LlmUsage } from "./llm";

/** Commandes Tauri exposées par le cœur Rust (noms identiques côté #[tauri::command]). */
export interface IpcCommands {
  app_version: { args: Record<string, never>; result: string };
  claude_status: {
    args: Record<string, never>;
    /** authMethod tel que le donne `claude auth status` ; apiKeyInEnv : une clé API passerait avant l'abonnement. */
    result: { installed: boolean; version: string | null; loggedIn: boolean; authMethod: string | null; apiKeyInEnv: boolean };
  };
  llm_call: {
    args: { callId: string; agent: AgentId; route: LlmRoute; systemPrompt: string; input: string; jsonSchema: string };
    result: { raw: string; usage: LlmUsage } | { error: string; resumeAt?: string };
  };
  /** Arrête un appel en cours ; renvoie false s'il était déjà terminé. */
  llm_cancel: { args: { callId: string }; result: boolean };
  llm_estimate: { args: { agent: AgentId; route: LlmRoute; inputChars: number }; result: { quotaPercent: number } };
  http_fetch: { args: { url: string }; result: { status: number; body: string; finalUrl: string } };
  run_command: { args: { cwd: string; program: string; args: string[] }; result: { code: number; stdout: string; stderr: string } };
  open_in_editor: { args: { path: string }; result: null };
}
export type IpcCommand = keyof IpcCommands;
