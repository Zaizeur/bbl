# PR — Trier les nouveautés de la veille

But : aider à choisir avant d'importer, chaque import consommant l'abonnement. Code seul, aucun appel à Claude.

- Ordre : compétences de l'arbre et leurs produits, outils et objectif du profil, source officielle, source de confiance,
  personne du catalogue ; à score égal, la plus récente. La raison est dite en quelques mots.
- Même annonce publiée par plusieurs sources (titres proches, mêmes numéros, 5 jours au plus) : une ligne, les autres repliées.
- « Écarter » retient l'adresse (réglage `bbl.veille.ecartes.v1`, 1000 au plus) ; « Remettre » l'annule.
- Fichiers : `packages/import/src/rank.ts`, `WatchPanel.tsx`, `runtime.ts`, `settings-store.ts`.
- Contrat touché : aucun, pas de migration.
- Limite : seul le titre est comparé ; une compétence au titre français ne reconnaît un titre anglais que par son slug ou ses produits.
- Tests : `rank.test.ts`, `watch-panel.test.tsx`.
