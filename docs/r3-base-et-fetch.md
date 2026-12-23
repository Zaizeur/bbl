# R3 (socle) — Base SQLite de l'app et commande http_fetch

- **But** : donner au thread Import les deux briques Rust qui manquaient pour relier la tranche Classer dans l'app.
- **Fichiers** : `src-tauri/src/fetch.rs`, `src-tauri/src/lib.rs` (plugin SQL + migrations, commande `http_fetch`), `Cargo.toml`, `capabilities/default.json`, `src/db/app-db.ts` (+ test).
- **Contrat touché** : aucun ; implémente `http_fetch` tel que déclaré dans `IpcCommands`.
- **Base** : `sqlite:bbl.db` via tauri-plugin-sql ; la migration 001 de `packages/contracts` est embarquée et appliquée au premier chargement. `openAppDb()` renvoie l'interface `Db` de la file (une seule connexion, clés étrangères activées). FTS5 vérifié sur le SQLite embarqué.
- **http_fetch** : http/https seulement, redirections suivies (10 au plus), délai 30 s, corps limité à 10 Mo, messages d'erreur en français ; renvoie `{ status, body, finalUrl }`.
- **Tests** : cargo (protocoles refusés, redirection + URL finale, page trop lourde, sur un serveur local), Vitest (adaptateur Db).
- **Suite** : le thread Import branche ses gestionnaires « import » et « classify » sur `openAppDb()` et `http_fetch`.
