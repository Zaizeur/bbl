# Sauvegarder et restaurer ses données

**But** : un PC perdu ou une base abîmée ne doit pas tout effacer. Rien ne part en ligne.

- Copie automatique au lancement quand une migration va s'appliquer (`sauvegardes/avant-mise-a-jour-*.db`, 5 gardées).
- Réglages › Sauvegarde : « Sauvegarder » (fichier choisi), « Restaurer » (vérifie, montre ce qui sera remplacé, confirme).
- Restaurer ne touche pas à la base ouverte : le fichier vérifié est mis en attente, BBL redémarre, range la base actuelle dans `sauvegardes/avant-restauration-*.db` puis installe la nouvelle.
- Refusé : fichier non SQLite, abîmé, d'une version plus récente, ou dont le schéma n'est pas exactement celui des migrations (aucun déclencheur ni vue ajoutés).
- Non inclus : les dossiers des mini-projets sur le disque.

**Fichiers** : `src-tauri/src/backup.rs`, `lib.rs`, `settings/BackupSettings.tsx`. Les commandes sont typées côté écran (comme `updates_configured`) : `packages/contracts` ne change pas, aucune migration.
**Tests** : `cargo test` (copie, rétention, refus, restauration) et `backup.test.tsx` (confirmation).
