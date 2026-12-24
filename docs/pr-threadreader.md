# PR : lien Thread Reader + texte copié (ticket #34)

- But : coller un lien Thread Reader suivi du texte du fil le rattache au post X, sans doublon.
- BBL ne lit jamais threadreaderapp.com (leurs conditions n'autorisent que leurs propres moyens d'accès). Un lien seul explique quoi copier.
- `url.ts` : `threadreaderapp.com/thread/<id>` = post X `<id>`.
- `repo.ts` : un post X est retrouvé par son numéro, quel que soit le compte dans l'adresse.
- `import-source.ts`, `classer.ts`, `InboxView.tsx` : message, recherche du post en cours d'analyse, libellés.
- Contrat, prompts, Rust, réseau : inchangés.
- Tests : `classer/thread.test.tsx`.
