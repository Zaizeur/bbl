# R1 — Moteur fiable (correctifs de l'audit du 22 déc.)

- **But** : à la limite Pro, attendre au lieu d'échouer ; aucun appel sans fin ; erreurs lisibles ; file jamais bloquée.
- **Fichiers** : `src-tauri/src/claude.rs`, `src-tauri/fixtures/cli/` (sorties réelles du CLI 2.1.355), `src/llm/claude-code-provider.ts`, `src/queue/task-queue.ts`, `src/queue/limite-pro.test.ts`.
- **Contrat touché** : aucun.
- **B1 limite Pro** : détection par `api_error_status = 429`, `api_error = usage_limit_reached` ou « You've hit your … limit » (5 h, hebdo, Opus) ; heure de reprise lue dans « resets 5:28pm (UTC) » → `resumeAt` ISO (autre fuseau : délai croissant de la file).
- **B1b** : la tâche reste « queued », essai non compté, file en pause jusqu'à `resumeAt`.
- **B6** : sortie hors schéma après les relances internes du CLI → `invalid_schema: <message>`, sans seconde relance côté BBL ; plus d'erreur vide.
- **B7** : la file ne choisit que les tâches dont un gestionnaire est branché.
- **Délai maximal** : 10 min par appel `claude -p`, puis arrêt du processus ; sorties lues dans des fils séparés.
- **Tests** : cargo (3 limites réelles + heure, schéma épuisé, délai), Vitest (chaîne provider → file à la limite, tâche sans gestionnaire, pas de double relance).
- **Reste R1** : arrêt d'un appel à la demande (commande `llm_cancel`, changement de contrat), type de connexion affiché (clé API prioritaire, B9), vrai nom du modèle dans les traces, tokens d'un appel en erreur.
