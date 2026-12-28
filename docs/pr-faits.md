# Repérer plus de faits dans les sources (`extractor@6`)

But : l'analyse d'une source perdait une partie de ses faits (73 % retrouvés le 24 décembre, 57 % sur le groupe de contrôle).

- Constat : le plafond de 12 affirmations. Les 4 erreurs plantées jamais relevées étaient dans des sources arrivées au plafond, ou juste dessous.
  Les retours d'expérience précis d'un auteur étaient aussi écartés comme des opinions.
- Consigne : lecture section par section, tableaux compris ; 30 affirmations au plus, autant que le contenu en mérite, sans remplissage ;
  remarques en passant sur un autre produit ; avis motivés, attribués à leur auteur.
- Schéma de sortie : 40 au plus, pour qu'un léger dépassement ne fasse pas tout perdre.
- Cours et projets : les 60 affirmations transmises sont partagées entre les sources, chacune prise du début à la fin.
  Avant, une ou deux longues docs récentes auraient pris toute la place.
- Un cours déjà écrit se juge sur le statut de ses affirmations, plus sur ce choix de 60, qui bouge avec le dossier.
- Fichiers : extractor/prompt.ts, extractor/schema.ts ; dossier.ts, verify.ts, LessonView.tsx, quiz.ts. Ni contrat ni migration.
- Fidélité : l'extrait est écrit avant l'affirmation, qui ne dit rien de plus que lui. Un premier essai (`extractor@5`, jamais fusionné)
  ajoutait trop souvent une date ou une cause prise dans une phrase voisine.
- Mesure (Sonnet 5.6 medium, juge Opus 5.6 à l'aveugle, 105 appels, seuils écrits avant les appels), `extractor@4` puis `extractor@6` :

| Sur 8 sources, 156 faits attendus | @4 | @6 |
| --- | --- | --- |
| Faits retrouvés | 52 % | 84 % |
| Erreurs plantées relevées | 5 sur 16 | 16 sur 16 |
| Citations exactes | 100 % | 100 % |
| Affirmations fidèles à leur extrait (4 sources jamais vues) | 77 % (76 %) | 97 % (95 %) |
| Coût moyen par import | 0,034 $ | 0,051 $ |

- À savoir : sur des billets d'opinion, environ une affirmation sur sept est une anecdote sans grand intérêt (2 % sur les 8 autres sources).
  Les 8 sources avaient déjà servi à juger `extractor@5` : le rappel de @6 confirme le sien (82 %), il ne le prouve pas à neuf.
- Limite : au-delà de 60 000 caractères, un texte est toujours coupé.
