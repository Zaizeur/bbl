# Contrat : table des réglages

**But.** Pouvoir garder les réglages et l'accueil dans SQLite plutôt que dans le localStorage de la webview.

**Fichiers.** `packages/contracts/migrations/004_app_setting.sql`, enregistrée dans `src-tauri/src/lib.rs`.

**Contrat touché.** 1.5.0 : nouvelle table `app_setting(key, value)`. Aucune table existante n'est modifiée. L'app la lit et la remplit dans la PR suivante.

**Tests.** `contracts.test.ts` (migration après les autres, une valeur par clé) ; `cargo test` vérifie que la migration est embarquée.
