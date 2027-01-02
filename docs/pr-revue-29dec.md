# Revue du 29 décembre (PR 90 à 100)

But : vérifier ensemble les ajouts du 29 décembre (recherche, sources longues, cours à jour, extraits de code, banc « agent », modèles, migration 006), puis corriger ce qui naît de leur combinaison.
Contrat touché : aucun (ni migration, ni prompt).

Corrigé, avec un test qui échouait avant pour chacun :
- **Recherche et PDF longs** : l'extrait affiché sous un résultat relisait tout le document avec un coût qui s'emballait (4,7 s pour 300 000 caractères, 44 s pour 1,5 million), à chaque lettre tapée et à chaque survol. Lecture par morceaux, arrêtée au passage trouvé, gardée d'un affichage à l'autre (`search/engine.ts`, `Search.tsx`).
- **Extraits de code et savoirs dépassés** : un exemple recopié d'une source restait affiché quand le point qu'il reprend devenait obsolète ou contesté, si le passage s'appuyait sur une autre preuve. Il est masqué dans le cours et n'entre plus dans la vidéo ; la scène déjà écrite est retirée (`LessonView.tsx`, `video/`).
- **Sources longues et cours** : l'Auteur recevait des affirmations de tout le document, mais seulement le début de son texte (60 000 caractères au plus). Pour une source lue par parties, il reçoit le début puis le texte autour de chaque citation, dans la même limite (`lesson/excerpt.ts`).
- **Sources longues et nouveautés d'un cours** : pour un cours d'avant le 29 décembre, plafonné à 60 affirmations, ce que « Lire la suite » apportait n'était jamais annoncé comme nouveau. Un cours récent qui connaît exactement 60 affirmations n'est plus pris pour un ancien (`lesson/changes.ts`).
- **Page relue et code** : une page importée avant la PR 95 avec son code mais sans ses retraits était dite « inchangée » et le restait. Le texte est repris sans nouvelle analyse, et les parties déjà lues suivent (`import-source.ts`, `repo.ts`).
- **Recherche et cours à jour** : l'analogie d'une partie entièrement remplacée, masquée dans le cours, était encore proposée par la recherche.
- **Recherche et lecture par parties** : une source encore en file était dite « Aucune affirmation » ; elle est dite « Pas encore analysée ».
- **Recherche** : un extrait à guillemets ou tirets typographiques n'était pas surligné dans la fiche de sa source.

Relu sans défaut trouvé : reprise et relance d'une lecture par parties, suppression ou fusion pendant une lecture ou un ajout au cours, score après un changement de confiance, libération de `regles.md`, CSV d'Excel sur le banc « agent », relance avec l'alias du modèle, sauvegarde avec la migration 006.

Limites : rien n'a été rejoué dans la vraie app ni avec le vrai Claude. Le nouveau texte transmis à l'Auteur pour une source longue n'est donc pas mesuré (les ajouts à un cours, mesurés le 29 décembre, utilisent le même découpage).

Tests : `search/long.test.ts`, `lesson/combined.test.tsx`, `import.test.ts`.
