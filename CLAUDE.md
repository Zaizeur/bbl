# BBL — mémoire partagée des threads

App desktop Windows (Tauri 2 + React 19/TS + Vite + Tailwind 4). Interface et contenus en **français**.
Spec de référence : Claude Doc « Spec v2 » (lien dans la mémoire du projet). Ne lire que la section utile.

## Structure
- `apps/desktop` : webview React (`src/`) et cœur Rust Tauri (`src-tauri/`).
- `packages/contracts` : contrats partagés (SQL, Zod, IPC, événements, Provider). Seul point de contact entre workstreams.
- `packages/import` : import des sources (articles, PDF), Extracteur, Juge de relations.
- `packages/demo` : faux fournisseur LLM et base de démo, pour les tests.
- `docs/` : specs courtes par PR/workstream (`docs/pr-N.md`).

## Commandes
- `pnpm install` · `pnpm typecheck` · `pnpm test` · `pnpm dev` (lance Tauri)
- Un seul fichier de test : `pnpm --filter @bbl/import exec vitest run src/extractor/extractor.test.ts` (ajouter `-t "nom"` pour un seul test).
- Rust : `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` (Windows ou Linux avec webkit2gtk ; sinon laisser la CI vérifier).

## Règles
- Prompt LLM modifié = version incrémentée (`extractor@2` → `extractor@3`) dans la même PR.
- Spec avant code : 10 à 20 lignes en tête de PR (but, fichiers, contrat touché, tests).
- Petites PR (~400 lignes max) avec tests. Changement de contrat = PR dédiée sur `packages/contracts`.
- Schéma SQL : ne jamais modifier une migration fusionnée ; ajouter `00N_nom.sql` et l'enregistrer dans `src-tauri/src/lib.rs`.
- Logique métier en TS ; secrets, processus, réseau en Rust via commandes Tauri typées.
- LLM : uniquement via le Claude Code CLI de l'utilisateur (`claude -p`), jamais de jeton collecté.
- Aucun code copié de learnharness (AGPL) : idées seulement.
- Économie de tokens : en local, ne relancer que les tests en échec ; la suite complète tourne en CI.
- Fin de thread : note de passation de 5 lignes dans la mémoire du projet.
