# Repérer plus de faits dans les sources (`extractor@6`)

But : l'analyse d'une source perdait une partie de ses faits (73 % retrouvés le 24 décembre, 57 % sur le groupe de contrôle).

- Constat : le plafond de 12 affirmations. Les 4 erreurs plantées jamais relevées étaient dans des sources arrivées au plafond, ou juste dessous.
  Les retours d'expérience précis d'un auteur étaient aussi écartés comme des opinions.
- Consigne : lecture section par section, tableaux compris ; 30 affirmations au plus, autant que le contenu en mérite, sans remplissage ;
  remarques en passant sur un autre produit ; avis motivés, attribués à leur auteur.
- Schéma de sortie : 40 au plus, pour qu'un léger dépassement ne fasse pas tout perdre.
- Cours et projets : les 60 affirmations transmises sont partagées entre les sources, chacune prise du début à la fin.
  Avant, une ou deux longues docs récentes auraient pris toute la place.
- Fichiers : extractor/prompt.ts, extractor/schema.ts, apps/desktop/src/lesson/dossier.ts. Ni contrat ni migration.
- Mesure : 8 sources neuves, seuils fixés avant les appels. EN ATTENTE ; ne pas fusionner avant.
- Limite : au-delà de 60 000 caractères, un texte est toujours coupé.
