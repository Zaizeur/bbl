# Remplir l'arbre avec les imports

- **But** : un contenu analysé fait apparaître sa compétence dans l'arbre, avec ses affirmations (aujourd'hui : exemples seulement).
- **Fichiers** : `packages/import/src/extractor/run.ts` (`saveExtraction`).
- **Contrat touché** : aucun (tables `skill` et `skill_claim` existantes). Prompt inchangé (`extractor@2`).
- **Choix** : la compétence proposée est ajoutée directement, sans validation préalable (pas de table pour la garder en attente, et la spec vise une compétence visible en moins de 2 minutes). Un slug déjà connu est réutilisé, jamais dupliqué. `skill.proposed` n'est émis qu'à la création.
- **Limites** : aucune arête entre compétences (l'Extracteur n'en rend pas) ; pas de retrait ni de fusion depuis l'écran ; les contenus analysés avant ce changement ne créent rien (la compétence proposée n'avait pas été gardée).
- **Tests** : création, slug déjà pris, rattachement, aucune affirmation, chaîne complète jusqu'à l'arbre.
