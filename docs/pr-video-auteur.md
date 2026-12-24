# Vidéo explicative, 2 sur 2 : l'Auteur écrit les scènes (PR18 de la Spec v2)

- **But** : depuis le cours d'une compétence, générer une vidéo (théorie, puis préparation à la pratique), l'enregistrer et la jouer dans l'écran Leçon.
- **Fichiers** : `apps/desktop/src/video/` (`prompt.ts`, `write.ts` entrée et contrôle, `videos.ts` file et base, `VideoPanel.tsx`) ; branchements dans `classer/runtime.ts`, `App.tsx`, `LessonView.tsx`, `tree/skill-edit.ts`.
- **Contrat touché** : aucun. Colonne `lesson.video_scenes`, tâche `video` et agent `author` existent déjà.
- **Prompt** : nouveau, `video@1`. Une vidéo = un appel, seulement à la demande.
- **Entrée** : le cours seul (passages prouvés et sûrs, schémas, analogies), les points interdits et le mini-projet en cours s'il existe. Jamais le texte des sources : la vidéo ne peut pas dire plus que le cours.
- **Peu de tokens** : un schéma ou un exemple du cours se cite par son numéro (F1, P4) et l'app le recopie. Les trois niveaux de richesse de la Spec v2 coûtaient surtout par ces schémas ; ils n'ont plus de raison d'être comparés.
- **Contrôle en code** : une scène est retirée si son schéma, son exemple ou ses preuves sont introuvables, si elle avance un chiffre absent de ses preuves, ou si elle reprend un point interdit. Plus d'un tiers retirées, moins de 2 scènes de théorie prouvées, ou aucune préparation à la pratique : vidéo refusée.
- **À la lecture** : les statuts sont relus. Une scène dont une preuve n'est plus sûre est retirée, et une autre vidéo est demandée s'il en reste moins des deux tiers.
- **Limite connue** : le code ne prouve pas qu'une phrase dite est fidèle à ses passages ; c'est ce que la mesure vérifie à la main.
- **Tests** : entrée, contrôle, file (succès, refus, panne, limite, doublon), statut changé après coup, fusion, écran.
- **Mesure** (24 déc., 8 cours, 8 appels Sonnet 5.6 medium, seuils fixés avant) : les 8 seuils sont tenus, `video@1` et le réglage sont gardés. Aucune vidéo refusée, aucun point interdit repris, 4 répliques sur 325 vont un peu plus loin que le cours, 4 min 10 à 5 min 33, 4 479 tokens de sortie en médiane. Une scène juste avait été retirée parce que le cours écrit « 11,3K » et la voix « 11 300 » : le contrôle accepte maintenant les deux. Réserve : relu par un seul modèle (Opus 5.6).
