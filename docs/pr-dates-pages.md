# Dater les pages officielles sans date

But : une date de publication juste, ou aucune. Elle décide quelle affirmation peut rendre l'autre obsolète (règle B10).

- openai.com : les articles n'ont ni balise meta ni `<time>` à eux ; la date sous le titre est lue.
- Bug corrigé : le repli sur `<time>` prenait la date d'une carte « article lié » (GPT-5, août 2025, daté de décembre 2026).
  Un `<time>` de menu, de marge, de pied du site ou de carte vers un autre article ne compte plus.
- Limite : une carte dont le `<time>` est à côté du lien, et non dedans, peut encore tromper (non vu sur les sites testés).
- Écarté : `dateModified` et `lastmod` de sitemap (docs vivantes). Une retouche rendrait « récente » une vieille affirmation,
  qui pourrait alors en remplacer une plus neuve.
- Déjà importé : la date enregistrée ne change pas (supprimer puis réimporter).
- Fichiers : packages/import/src/extract.ts. Aucun contrat, migration ni prompt. Tests : dates.test.ts.
