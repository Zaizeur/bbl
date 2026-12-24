# Réponses courtes aux quiz (suite de PR13)

- **But** : 1 à 3 questions par quiz où la personne écrit sa réponse ; l'agent Correcteur la corrige et explique l'erreur.
- **Fichiers** : `apps/desktop/src/quiz/` (`quiz.ts` format, `grade.ts` correction, `prompt.ts`, `quizzes.ts`, `QuizPanel.tsx`), `review/`, `tree/skill-edit.ts`, `settings/agent-settings.ts`.
- **Contrat touché** : aucun. La tâche `grade` et l'agent `grader` existent déjà ; pas de migration.
- **Prompts** : `quiz@3` (ajoute `shorts` avec réponse attendue et points exigés), `grade@1`.
- **Correction** : un seul appel par quiz, via la file, avec les réponses gardées dans la tâche (limite ou coupure : rien n'est perdu). Juste = tous les points exigés et aucune affirmation fausse, décidé en code. Sans réponse courte, rien ne change : correction immédiate, aucun appel.
- **Révision** : pas d'appel à Claude. La personne écrit, voit la réponse attendue et les points, puis se note elle-même (« J'avais juste » / « J'avais faux »).
- **Tests** : contrôle des questions courtes, verdict, file (limite, panne, double envoi, relance), écran du quiz et de révision.
- **Hors périmètre** : champ « ton raisonnement », contester une note, habillage.
