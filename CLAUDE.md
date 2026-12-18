# BBL — mémoire partagée des threads

App desktop Windows (Tauri 2 + React 19/TS + Vite + Tailwind 4). Interface et contenus en **français**.
Spec de référence : Claude Doc « Spec v2 » (lien dans la mémoire du projet). Ne lire que la section utile.

## Structure
- `apps/desktop` : webview React (`src/`) et cœur Rust Tauri (`src-tauri/`).
- `packages/contracts` : contrats partagés (SQL, Zod, IPC, événements, Provider). Seul point de contact entre workstreams.
- `docs/` : specs courtes par PR/workstream (`docs/pr-N.md`, `docs/ws-N.md`).

## Commandes
- `pnpm install` · `pnpm typecheck` · `pnpm test` · `pnpm dev` (lance Tauri)
- Rust : `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` (Windows ou Linux avec webkit2gtk ; sinon laisser la CI vérifier).

## Règles
- Spec avant code : 10 à 20 lignes en tête de PR (but, fichiers, contrat touché, tests).
- Petites PR (~400 lignes max) avec tests. Changement de contrat = PR dédiée sur `packages/contracts`.
- Logique métier en TS ; secrets, processus, réseau en Rust via commandes Tauri typées.
- LLM : uniquement via le Claude Code CLI de l'utilisateur (`claude -p`), jamais de jeton collecté.
- Aucun code copié de learnharness (AGPL) : idées seulement.
- Économie de tokens : en local, ne relancer que les tests en échec ; la suite complète tourne en CI.
- Fin de thread : note de passation de 5 lignes dans la mémoire du projet.
