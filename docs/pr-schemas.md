# Schémas manquants dans les cours

But : chaque partie d'un cours garde son schéma.

Cause, lue dans les cours enregistrés (`mesure-parcours/`) :
- le Vérificateur retirait en entier tout schéma dont un détail dépassait ses preuves (3 cours MCP sur 3,
  une partie sur 5), alors qu'un passage dans le même cas reste, marqué ;
- le contrôle en code prenait « étapes 3 et 5 » pour des chiffres à prouver (1 schéma).

Changement : un schéma « unsupported » reste, avec « Non confirmé par tes sources » ; « forbidden » le retire toujours.
La vidéo ne reprend pas un schéma marqué. Dans un schéma `steps` ou `cycle`, le numéro d'une de ses étapes ne se prouve pas.

Fichiers : `lesson/{course,verify,author}.ts`, `lesson/FigureView.tsx`, `video/write.ts`. Aucun contrat, prompt ni migration.
Les cours déjà écrits ne changent pas.

Reste : un schéma n'a qu'un seul extrait de source, d'où des marques sur des détails que la source dit ailleurs
(`prompts/list` cité à côté de `prompts/get`).

Tests : `lesson.test.tsx`, `video.test.tsx`.
