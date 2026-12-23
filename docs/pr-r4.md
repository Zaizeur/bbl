# R4 : catalogue des sources officielles (PR20 minimale)

But : une source importée depuis un site officiel est enregistrée en niveau A, pour que la fraîcheur fonctionne (constat 5 de l'audit).

- `packages/import/src/catalog.ts` : table éditeur → produits, hôtes exacts, organisations GitHub / Hugging Face ; `publisherFor`, `isOwnProduct`.
- `import-source.ts` : `source.product` = nom de l'éditeur, niveau A. Source réutilisée par domaine ET éditeur.
- `relations/trust.ts` : A seulement sur les produits de l'éditeur.
- Contrats, schéma et prompts : inchangés.
- Tests : `catalog.test.ts`, un cas dans `import.test.ts`.

Hors périmètre : fiches de personnes (niveau B), catalogue affiché dans l'app, niveau des sources déjà importées (inchangé).
