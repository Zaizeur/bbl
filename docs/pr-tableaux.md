# Lire les tableaux des pages importées

But : ne plus perdre les faits rangés dans un tableau (prix, limites, réglages).

- Constat (28 déc.) : les cases d'une rangée étaient collées. Sur une page de tarifs, « 2500 » et « 500 » devenaient « 2500500 »,
  et « medium → high » devenait « mediumhigh » : ni l'analyse ni une citation ne pouvaient s'en servir.
- Une rangée = une ligne, cases séparées par « | ». Un tableau de mise en page (listes, titres, code dans les cases) garde ses paragraphes.
- README GitHub : même séparateur pour les tableaux écrits en HTML.
- Page déjà importée : « Vérifier les changements » la relit avec ses tableaux et refait l'analyse. Seule la mise en texte ayant changé,
  sa date de publication est gardée.
- Limite : une case fusionnée sur plusieurs rangées n'est écrite que sur la première.
- Fichiers : packages/import/src/extract.ts, import-source.ts, platforms.ts. Aucun contrat, migration ni prompt.
- Tests : tables.test.ts, import.test.ts, platforms.test.ts.
