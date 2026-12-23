# PR15 (Spec v2), première moitié — corroboration et arbitrage

- **But** : trancher les contradictions que les règles de confiance laissent « contestées ».
- **Fichiers** : `packages/import/src/relations/{corroborate,arbitrate}.ts`, `apps/desktop/src/classer/{ArbitrationPanel,InboxView}.tsx`.
- **Contrat touché** : aucun. Prompts inchangés (`relation_judge@1`).
- **Corroboration (code)** : un côté tranche avec une source A, ou deux sources B de domaines différents dont aucune ne cite l'autre. Seules les affirmations jugées « same » corroborent ; la relation est gardée en `refines` avec la preuve préfixée `[même]`. Le gagnant redevient « current » ; l'autre ne devient « obsolete » que si une source officielle plus récente appuie le gagnant.
- **Arbitrage** : garder l'ancienne, adopter la nouvelle, les deux. L'affirmation écartée passe « rejected » (jamais « obsolete »). Annulation du dernier choix tant que l'écran reste ouvert.
- **Inbox** : chaque import affiche aussi la compétence qu'il nourrit.
- **Limites** : l'annulation ne survit pas à un redémarrage ; deux textes collés sans lien n'ont pas de domaine et ne corroborent pas.
- **Tests** : corroboration (deux B, même domaine, citation, C, source officielle), trois choix et annulation, écran.
