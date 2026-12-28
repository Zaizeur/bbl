# Garder un cours à jour, 1 sur 2 : passages dépassés

- **But** : quand un savoir du cours devient obsolète, écarté ou contesté, montrer quels passages sont touchés, pourquoi et par quoi ils sont remplacés, puis ne changer que ceux-là, sans perdre la progression.
- **Avant** : un passage touché était masqué sans explication, et la seule issue était de réécrire tout le cours, donc de perdre le quiz, la vidéo et le diagnostic.
- **Fichiers** : `apps/desktop/src/lesson/` (`changes.ts` calcul et remplacement, `impact.ts`, `ChangesPanel.tsx`, `lessons.ts`, `LessonView.tsx`), `review/follow.ts`, `quiz/`, `video/`, `home/`.
- **Contrat touché** : aucun (ni migration, ni prompt). Champs facultatifs dans les JSON de `lesson` : `at` et `was` par passage, `at` pour le quiz et la vidéo.
- **Remplacement en code, sans appel à Claude** : le nouveau texte est celui des affirmations actuelles (« remplacée par », suivi jusqu'au bout). Il n'est donc jamais plus que ce que disent les sources. Le même changement ne se répète pas d'une section à l'autre. Le remplaçant fait partie du dossier de la compétence sans y être rattaché : sa source garde son propre classement. L'ancien texte est gardé : il revient si le remplacement est annulé.
- **Ce qui ne change pas** : qui rend un savoir obsolète (source officielle seulement). Un passage contesté, ou sans remplaçant, reste masqué et peut revenir.
- **Ce qui suit** : la leçon garde son identifiant, donc quiz, vidéo et diagnostic restent. Une carte de révision dont le savoir est remplacé laisse place à une question sur la nouvelle version, due tout de suite. Quiz et vidéo disent combien de passages ils ne connaissent pas. Une partie « déjà sue » se rouvre si elle change.
- **Accueil** : le cours le plus touché passe en tête des conseils.
- **Limites** : style plus sec qu'un passage rédigé ; un schéma dépassé reste masqué ; les points nouveaux sont annoncés, leur ajout au cours vient dans la PR suivante.
- **Tests** : `lesson/changes.test.tsx`.
