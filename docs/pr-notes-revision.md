# Révision : notes « difficile » et « facile »

- **But** : après une bonne réponse, pouvoir dire si c'était difficile ou facile, pour que FSRS ramène la question plus tôt ou plus tard.
- **Fichiers** : `apps/desktop/src/review/` (`review.ts`, `ReviewPanel.tsx`), `mastery/repo.ts` (`applyReview`).
- **Contrat touché** : aucun. Aucun prompt, aucun appel à Claude.
- **Choix** : la réponse est enregistrée « bien » dès la validation, puis « difficile » ou « facile » recalcule la même révision. Quitter l'écran ne perd rien. Une réponse fausse reste « à revoir », sans choix.
- **Réponse écrite** : la personne se note avec quatre boutons.
- **Tests** : ordre des échéances, une seule révision comptée, boutons à l'écran.
