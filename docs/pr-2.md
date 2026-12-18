# PR2 — Contrats (WS0)

- **But** : figer les contrats partagés pour que les workstreams avancent en parallèle.
- **Fichiers** : `packages/contracts/migrations/001_init.sql`, `src/entities.ts` (Zod), `src/diode.ts`, `src/llm.ts` (agents, préréglages, `Provider`, `LlmRoute`), `src/events.ts`, `src/ipc.ts`.
- **Contrat touché** : tous (création, version 1.0.0).
- **Choix** : noms SQL en anglais snake_case, Zod en camelCase ; textes d'interface en français ailleurs. Les 8 agents et 3 préréglages reprennent le tableau de la spec. `task_queue` et `llm_call` servent à la pause/reprise et aux traces.
- **Tests** : la migration s'applique sur SQLite vide (node:sqlite), règles de diode (priorité rouge > orange > jaune > vert > bleu > gris), préréglages complets, validation Zod.
- **Suite (PR3)** : faux fournisseur qui rejoue des réponses enregistrées + base de démo de 30 compétences dans les 6 couleurs.
- **À faire plus tard** : tauri-specta pour générer les types Rust ↔ TS quand le cœur Rust exposera llm_call (PR4).
