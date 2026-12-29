# Demander la version précise des modèles

**But.** Pendant les essais, le réglage « sonnet » a lancé Sonnet 5.5. Cause : le CLI traduit lui-même l'alias, selon
sa version (2.1.319 : « sonnet » et « opus » = 5.5 ; 2.1.358 : 5.6). Vérifié avec les deux CLI contre un faux serveur.

**Changement.** `claude.rs` passe l'identifiant exact (`claude-sonnet-5-6`, `claude-opus-5-6`, `claude-haiku-5-5`).
L'alias reste utilisé si l'utilisateur a réglé `ANTHROPIC_DEFAULT_*_MODEL` ou passe par Bedrock, Vertex ou Foundry
(système ou `env` de `settings.json`),
et en relance unique si la version est refusée. Réglages › Agents montre le modèle qui a vraiment répondu (table
`llm_call`) et signale une autre version de la même famille.

**Contrat.** Aucun changement (`LlmUsage.model` existait). **Prompts.** Inchangés.

**Fichiers.** `src-tauri/src/claude.rs`, `src/settings/models.ts`, `src/settings/AgentSettingsView.tsx`.

**Tests.** `settings/models.test.tsx`, tests Rust de `claude.rs`.

**À retenir.** À chaque nouvelle version d'un modèle : changer les deux listes (un test les compare).
