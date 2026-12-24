# Répétition espacée et maîtrise d'une compétence (étape « quiz », sans LLM)

- **But** : planifier les révisions (FSRS) et enregistrer l'avancement d'une compétence, sur la base locale.
- **Fichiers** : `apps/desktop/src/mastery/` (`schedule.ts` calcul pur, `repo.ts` lecture et écriture) ; dépendance `ts-fsrs` 5 (MIT).
- **Contrat touché** : aucun, pas de migration (`review_card`, `mastery` ; `computeDiode` fait déjà « acquise = quiz ET projet », jaune sous 90 %).
- **Choix** : `due_at` = instant exact où la probabilité de rappel passe à 90 %, donc la dernière révision se déduit (`due_at` − `stability` jours) sans nouvelle colonne. Une carte naît de sa première réponse. Pas d'intervalle arrondi ni aléatoire. Un oubli sur une carte neuve la fait revenir dans quelques heures.
- **Hors périmètre** : génération des quiz, seuil de réussite, écran de révision, `quiz_attempt` (exige une leçon).
- **Tests** : calcul des échéances, oubli, et parcours en base gris → bleu → vert → jaune → vert lu par l'arbre.
