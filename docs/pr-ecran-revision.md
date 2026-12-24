# Écran de révision (répétition espacée)

- **But** : sur l'Accueil, reposer les questions de quiz arrivées à échéance, une par une, avec correction immédiate ; la réponse replanifie la carte (juste = « good », faux = « again »).
- **Fichiers** : `apps/desktop/src/review/` (`review.ts`, `ReviewPanel.tsx`) ; branchements dans `home/HomeView.tsx`, `App.tsx` et `tree/tree-data.ts` ; `Asked` et `Corrected` repris de `quiz/QuizPanel.tsx`.
- **Contrat touché** : aucun. Aucun appel à Claude.
- **Questions écartées** : celles dont une preuve n'est plus sûre. La carte est gardée (un arbitrage peut la rétablir), n'est pas posée et ne met plus la compétence en jaune.
- **Choix** : le panneau « Révisions dues » montre toutes les cartes dues, y compris celles d'une compétence pas encore acquise. Les réponses sont remélangées à chaque échéance.
- **Hors périmètre** : notes « difficile » et « facile », rappel système, habillage.
- **Tests** : sélection et écartement, replanification, double réponse, parcours à l'écran.
