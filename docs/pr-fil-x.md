# PR : fil X complet (ticket #31)

- But : un lien `x.com/…/status/…` ne donne qu'un post (oEmbed) ; l'utilisateur colle le fil complet, qui remplace le post.
- Pas de lecture des pages X, pas d'API payante (question ouverte au ticket).
- `import-source.ts` / `repo.ts` : texte collé sous un lien X déjà importé = remplacement si le post y figure (statut `replaced`), même entrée, même source, même adresse.
- `classer.ts` / `pipeline.ts` : analyse relancée ; les affirmations déjà là sont gardées (statuts, arbitrages), seules les nouvelles sont ajoutées, sur la même compétence.
- `InboxView.tsx` : message « Seul ce post a été lu… » et bouton « Coller le fil complet ».
- Contrat, prompts, Rust : inchangés.
- Tests : `apps/desktop/src/classer/thread.test.tsx` et `InboxView.test.tsx`.
