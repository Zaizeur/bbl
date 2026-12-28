# Lire les sources très longues en entier

But : un texte de plus de 60 000 caractères était coupé à l'import ; les longs PDF, documentations et transcriptions perdaient la suite de leurs faits.

## PR 1 : contrat (migration 006)
- Table `item_part` : une ligne par partie lue, avec la réponse de Claude. Elle permet de reprendre après une fermeture ou une limite
  d'abonnement sans repayer, et de dire ce qui n'a pas été lu. Elle part avec son contenu.

## PR 2 : lecture par parties (`extractor_part@1`)
- Jusqu'à 40 000 caractères, rien ne change : un appel, `extractor@6`. Au-delà, des parties de 30 000 caractères environ, coupées entre deux
  paragraphes, sans recouvrement.
- Chaque partie reçoit le résumé, la compétence et les affirmations déjà relevées. Elle est gardée dès sa réponse ; la tâche repart ensuite
  dans la file (`more`), si bien qu'un cours ou une correction passe entre deux parties.
- Quand tout est lu, les parties sont réunies : redites retirées (même citation, ou mêmes mots, mêmes chiffres et même négation), une seule
  compétence, un seul résumé, puis enregistrées comme avant.
- Usage : 10 analyses au plus sans rien demander (environ 300 000 caractères). Au-delà, la Boîte de réception dit quelle part a été lue et où
  commence le reste, avec un bouton « Lire la suite (N analyses Claude) ». Il apparaît aussi sur les contenus coupés par une ancienne version.
- Une réponse inexploitable ne bloque pas les autres parties : la sienne compte comme non lue et se relit par le même bouton.
- Page relue : les passages inchangés ne repassent pas par Claude.
- Juge de relations : 150 paires au plus par contenu (les plus proches), comme le maximum d'avant.
- PDF : 500 pages au plus au lieu de 200 ; au-delà il est refusé avec un message, la fin n'est plus ignorée en silence.
- Fichiers : packages/import (extractor/parts.ts, prompt.ts, run.ts, pipeline.ts), file d'attente, classer.ts, runtime.ts, InboxView.tsx.

## Mesure (29 déc., vrai Claude, seuils écrits avant les appels)
Trois sources neuves de 87 000 à 162 000 caractères, 67 faits attendus tirés de passages choisis au hasard, notation à l'aveugle par Opus.
24 lectures par le vrai code de l'app (Sonnet 5.6) et 3 notations.

| | avant (coupé) | parties de 60 000 | parties de 30 000 (retenu) |
|---|---|---|---|
| Faits retrouvés | 22 % | 42 % | **70 %** |
| Faits situés après 60 000 caractères | 0 % | 34 % | **66 %** (seuil 50) |
| Affirmations fidèles à leur extrait | 98 % | 95 % | 93 % (seuil 90) |
| Redites | 0 % | 0,5 % | 0,3 % (seuil 5) |
| Coût pour les trois sources (équivalent API) | 0,44 $ | 0,96 $ | 1,48 $ |

- Citations exactes : 337 sur 338. Coût : 0,41 $ pour 100 000 caractères (seuil 0,50).
- Arrêt forcé en cours de lecture : à la reprise, aucune partie déjà lue n'a été repayée.
- Limites : les écarts de fidélité signalés sont surtout des précisions prises ailleurs dans la source, hors de l'extrait cité ; sur un essai
  dense (l'article de 87 000 caractères), la moitié des faits attendus manque encore.
