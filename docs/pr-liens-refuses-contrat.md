# Contrat : liens refusés

- **But** : retenir qu'un lien a été retiré à la main ou qu'une proposition a été ignorée, pour qu'un import ou Claude ne le repose pas.
- **Fichiers** : `packages/contracts/migrations/005_skill_link_refused.sql`, enregistrée dans `src-tauri/src/lib.rs`.
- **Contrat touché** : 1.6.0, nouvelle table `skill_link_refused(a_id, b_id, refused_at)`, une ligne par paire. Aucune table existante modifiée. L'app l'utilise dans la PR suivante.
- **Tests** : unicité de la paire, ordre imposé, effacement avec la compétence.
