# Quiz : « ton raisonnement » et contestation d'une note

- **But** : sous chaque question à choix ou d'ordre, un champ facultatif ; si la réponse est fausse, l'explication vise ce raisonnement (Spec v2). Une réponse écrite comptée fausse peut être relue, une seule fois.
- **Fichiers** : `apps/desktop/src/quiz/` (`grade.ts`, `prompt.ts`, `quizzes.ts`, `QuizPanel.tsx`).
- **Contrat touché** : aucun (tâche et agent `grade` existants, JSON de `quiz_attempt.answers`). Pas de migration.
- **Prompt** : `grade@2`, mesuré le 28 déc. avec Sonnet low (tous les seuils tenus ; Haiku laissait passer 1 consigne glissée sur 9, voir docs/pr-correcteur-sonnet.md).
- **Coût** : un appel par quiz au plus (réponses écrites et raisonnements ensemble) ; rien si aucune réponse écrite et aucune erreur raisonnée. Une contestation = un appel.
- **Choix** : le score des choix et des ordres reste calculé en code. La contestation ne peut pas ajouter d'idée à la réponse : elle a été écrite après lecture de la correction. Sans réponse écrite, une panne du Correcteur ne retient jamais le résultat.
- **Hors périmètre** : raisonnement en révision (aucun appel là), habillage.
- **Tests** : appel seulement si utile, panne, contestation acceptée ou refusée, carte de révision, écran.
