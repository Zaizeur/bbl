# Garder un cours à jour, 2 sur 2 : points nouveaux

- **But** : quand une source apporte du nouveau, l'ajouter au cours en place, sans réécrire le reste ni perdre quiz, vidéo et progression.
- **Fichiers** : `apps/desktop/src/lesson/` (`extend.ts` dossier réduit et ajout, `changes.ts`, `lessons.ts`, `ChangesPanel.tsx`, `LessonView.tsx`).
- **Contrat touché** : aucun (ni migration, ni prompt modifié). La tâche `lesson` gagne un champ facultatif `extends`.
- **Comment** : l'Auteur (`author_course@2`) reçoit un dossier réduit aux affirmations nouvelles et au voisinage de leur citation (300 caractères de chaque côté, avec les retours à la ligne de la source, lignes courtes complétées), puis le Vérificateur relit. Mêmes contrôles qu'un cours entier. On garde les parties du concept, les pièges, les avant / après et une ligne d'essentiel ; objectifs et « pourquoi » du cours restent.
- **Taille** : une partie pour un ou deux points, deux jusqu'à quatre, trois au-delà (limite posée dans le format de réponse, pas dans le prompt).
- **Nouveau** = affirmation sûre arrivée depuis l'écriture, qui ne redit pas un point connu du cours.
- **Schéma dépassé** : si son savoir a un remplaçant, celui-ci fait partie de l'ajout, et la nouvelle partie apporte un nouveau schéma.
- **Toujours sur clic**, deux appels ; « Ne plus les signaler » les écarte. Limite d'abonnement et fermeture de l'app : même reprise que pour un cours.
- **Aussi corrigé (PR 93)** : un piège ne redit plus le même changement que le concept ; l'analogie d'une partie entièrement remplacée est masquée ; les cartes déjà relayées ne sont plus comptées.
- **Tests** : `lesson/extend.test.tsx`.
- **Mesure** (Sonnet 5.6, 6 ajouts, 20 appels, seuils écrits avant) : aucun refus, aucun passage retiré sur 110, aucun point interdit affirmé, 97 % des passages fidèles à la relecture manuelle (les trois écarts sont signalés par le Vérificateur). Un premier passage écrivait trop de parties, d'où la limite ci-dessus ; un seul essai, sur les mêmes cas.
