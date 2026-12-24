import type { AgentId, LlmImage, LlmRoute, LlmUsage } from "./llm";

export interface PracticeFile {
  path: string;
  content: string;
}
/** content null : fichier absent, ou illisible pour la raison donnée dans problem. */
export interface PracticeRead {
  path: string;
  content: string | null;
  problem: string | null;
}

/** Commandes Tauri exposées par le cœur Rust (noms identiques côté #[tauri::command]). */
export interface IpcCommands {
  app_version: { args: Record<string, never>; result: string };
  claude_status: {
    args: Record<string, never>;
    /** authMethod tel que le donne `claude auth status` ; apiKeyInEnv : une clé API passerait avant l'abonnement. */
    result: { installed: boolean; version: string | null; loggedIn: boolean; authMethod: string | null; apiKeyInEnv: boolean };
  };
  llm_call: {
    args: { callId: string; agent: AgentId; route: LlmRoute; systemPrompt: string; input: string; jsonSchema: string; images?: LlmImage[]; webDomains?: string[] };
    result: { raw: string; usage: LlmUsage } | { error: string; resumeAt?: string };
  };
  /** Arrête un appel en cours ; renvoie false s'il était déjà terminé. */
  llm_cancel: { args: { callId: string }; result: boolean };
  llm_estimate: { args: { agent: AgentId; route: LlmRoute; inputChars: number }; result: { quotaPercent: number } };
  http_fetch: { args: { url: string }; result: { status: number; body: string; finalUrl: string } };
  /**
   * Demande un emplacement à l'utilisateur, y crée un sous-dossier neuf et y écrit les fichiers de départ.
   * Rend le chemin du dossier, ou null si l'utilisateur annule. Un projet qui a déjà son dossier le garde.
   */
  practice_create: { args: { projectId: string; name: string; files: PracticeFile[] }; result: string | null };
  /** Lit des fichiers du dossier d'un projet (chemins relatifs contrôlés en Rust) ; null si le projet n'a pas de dossier. */
  practice_read: { args: { projectId: string; paths: string[] }; result: { folder: string; files: PracticeRead[] } | null };
  /** Ouvre le dossier d'un projet dans l'explorateur de fichiers. BBL n'exécute jamais rien de ce dossier. */
  practice_open: { args: { projectId: string }; result: null };
}
export type IpcCommand = keyof IpcCommands;
