# PR7 — Réglages des agents et préréglages (WS1)

- **But** : Réglages › Agents : un préréglage en un clic (Économe, Équilibré, Qualité max), puis modèle, effort et activation par agent.
- **Fichiers** : `src/settings/agent-settings.ts` (logique), `src/settings/AgentSettingsView.tsx` (écran), branchement dans `App.tsx` ; la coque affiche désormais le titre de chaque écran.
- **Contrat touché** : aucun (utilise `PRESETS`, `AgentId`, `LlmRoute`).
- **Modèle** : on enregistre `{ preset, overrides }` ; `resolveRoute` fusionne. Un écart identique au préréglage est retiré ; appliquer un préréglage efface les écarts.
- **Stockage** : localStorage de la webview (local à la machine), validé par Zod ; une valeur illisible revient à Équilibré. À migrer vers SQLite quand une table de réglages existera.
- **Tests** : routes par défaut, écarts, préréglage, valeur corrompue, écran (changement de modèle, badge « personnalisé », enregistrement).
- **Reste** : version du prompt par agent et estimation du quota par agent (après les traces réelles).
