# Diagnostic de départ (Spec v2 : « 3 à 5 questions ; ce qui est déjà su est résumé en une ligne »)

- **But** : avant de lire un cours, se situer en 3 à 5 questions ; les parties déjà sues sont repliées en une ligne et la compétence passe au bleu, jamais au vert.
- **Fichiers** : `apps/desktop/src/quiz/` (`diagnostic.ts`, `DiagnosticPanel.tsx`, `quizzes.ts`), `lesson/` (`lessons.ts`, `LessonView.tsx`), `classer/runtime.ts`, `App.tsx`.
- **Contrat touché** : aucun (colonne `mastery.diagnostic` existante). **Aucun prompt** : les questions sont celles du quiz de la compétence, préparé par le même appel.
- **Choix** : questions corrigées en code (choix, remise en ordre), « Je ne sais pas » possible, sans correction affichée. Une partie du cours est repliée si ses questions posées sont toutes justes ; elle reste dépliable.
- **Quiz noté** : il ne repose pas les questions du diagnostic. Le diagnostic n'est proposé que s'il en reste au moins 5, et pas après un quiz déjà passé.
- **Tests** : `quiz/diagnostic.test.tsx` (choix des questions, parties sues, pas de vert, quiz amputé des questions posées, cours replié).
- **Limite** : une bonne réponse au hasard peut replier une partie (1 chance sur 4) ; pas de carte de révision créée par le diagnostic.
