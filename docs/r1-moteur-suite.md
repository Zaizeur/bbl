# R1 (suite) — Annulation, type de connexion, vrai modèle

- **But** : finir le moteur fiable de l'audit : arrêter un appel à la demande, montrer quelle connexion Claude Code utilise, tracer le modèle réellement servi.
- **Fichiers** : `packages/contracts/src/{ipc,llm}.ts` (1.1.0), `src-tauri/src/{claude,lib}.rs`, `src/llm/claude-code-provider.ts` (+ tests).
- **Contrat touché** : oui, ajouts compatibles : `llm_call.args.callId`, commande `llm_cancel`, `claude_status.authMethod` et `apiKeyInEnv`, `LlmUsage.model` (optionnel).
- **Annulation** : chaque appel a un `callId` ; l'`AbortSignal` de la requête déclenche `llm_cancel`, le cœur Rust arrête le processus `claude` et renvoie `cancelled`.
- **Connexion** : `claude auth status --json` est lu (son code de sortie vaut 0 même sans connexion : le statut « connecté » était faux jusqu'ici). Une clé `ANTHROPIC_API_KEY` présente est signalée (elle passe avant l'abonnement et serait facturée), sans être retirée.
- **Modèle** : nom réel lu dans `modelUsage` (ex. `claude-sonnet-5-6`) et écrit dans les traces à la place de l'alias.
- **Tests** : cargo (annulation, statut JSON, nom du modèle), Vitest (annulation de bout en bout, trace du modèle, alerte clé API).
- **Reste** : tokens d'un appel en erreur (le contrat d'erreur ne porte pas l'usage).
