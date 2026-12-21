# PR4 — Provider Claude Code CLI et traces (WS1)

- **But** : faire passer les appels LLM par le Claude Code de l'utilisateur (abonnement Pro) et tracer chaque appel.
- **Fichiers** : `src-tauri/src/claude.rs` (détection, appel, lecture du résultat), commandes `claude_status` et `llm_call` dans `lib.rs`, `src/llm/claude-code-provider.ts` (Provider + `sqlTraceSink`).
- **Contrat touché** : aucun ; implémente `Provider` et les commandes IPC `claude_status` / `llm_call` de la PR2.
- **Appel** : `claude -p --model --effort --output-format json --json-schema --tools "" --strict-mcp-config --no-session-persistence --system-prompt-file`, entrée sur stdin, dossier temporaire vide supprimé ensuite, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, sans shell ni fenêtre console.
- **Écart à la spec** : `--output-format json` au lieu de `stream-json` (même usage et durée, un seul objet à lire ; le streaming viendra si un écran en a besoin).
- **Validation** : schéma JSON dérivé du schéma Zod ; une seule relance si la sortie est invalide ; usage cumulé sur les essais.
- **Limite Pro** : message de limite du CLI → erreur `rate_limited` (la file de la PR5 mettra en pause).
- **Tests** : cargo (arguments, lecture de l'usage, détection de la limite), Vitest (validation, relance unique, limite, statut).
- **Reste** : annulation par arrêt du processus (PR5, avec la file), lecture de l'heure de reprise.
