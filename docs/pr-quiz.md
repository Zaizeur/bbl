# Quiz difficile (PR13 de la Spec v2, version simple)

- **But** : depuis le cours d'une compétence, un quiz difficile, corrigé, avec l'explication de chaque erreur ; le résultat alimente la répétition espacée et la maîtrise.
- **Fichiers** : `apps/desktop/src/quiz/` (`quiz.ts` format, contrôle et correction, `prompt.ts`, `quizzes.ts` file et base, `QuizPanel.tsx`) ; branchements dans `classer/runtime.ts` et `App.tsx`.
- **Contrat touché** : aucun. Colonne `lesson.quiz`, table `quiz_attempt`, tâche `quiz` et agent `author` existent déjà.
- **Prompt** : nouveau, `quiz@1`. Un quiz = un appel, à la demande.
- **Entrée** : les passages du cours encore sûrs et prouvés (P1, P2…) avec leurs citations, les points interdits, les questions déjà posées avec leur texte à examiner. Ni le texte des sources ni le prompt du cours : un changement de `author_course` ne touche pas le quiz.
- **Formes** : choix parmi 4 (dont « trouve le problème » dans un prompt ou une config) et remise en ordre. Tout se corrige en code, sans appel.
- **Contrôle en code** : une question est retirée si elle ne cite aucun passage, n'a pas exactement une bonne réponse, répète une réponse, avance un chiffre absent de ses preuves, trahit la bonne réponse par sa longueur, ou reprend un point contesté, obsolète ou écarté (comme bonne OU mauvaise réponse). Moins de 5 questions, ou plus d'un tiers retirées : quiz refusé.
- **À la lecture** : les statuts sont relus. Une question dont une preuve n'est plus sûre disparaît et ne compte pas.
- **Correction** : à la fin, d'un bloc. Pour chaque question : pourquoi ta réponse est fausse, pourquoi la bonne est juste, un exemple simple, le passage du cours et sa source.
- **Résultat** : seuil 80 %. Chaque question devient une carte FSRS autonome (JSON de la question ; juste = « good », faux = « again »). Un quiz ne se passe qu'une fois, puisque la correction donne les réponses : après un échec, on en écrit un autre, qui insiste sur les questions ratées.
- **Hors périmètre** : réponse courte et Correcteur LLM, champ « ton raisonnement », Vérificateur pédagogique, écran de révision, habillage.
- **Limite connue** : le code ne prouve pas qu'une clé est juste ni qu'une mauvaise réponse est vraiment fausse ; c'est ce que la mesure vérifie à la main.
