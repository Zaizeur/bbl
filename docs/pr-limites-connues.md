# Corriger quatre limites connues

But : fermer des limites notées par les revues précédentes. Aucun contrat, migration ni prompt.

- Base plus récente que l'app : message en français sur tous les écrans, avec quoi faire (`db/app-db.ts`, `DatabaseNotice.tsx`).
- Juger une source fiable (ou revenir dessus) ajuste le score des contenus déjà importés, sans appel à Claude (`trust-choices.ts`).
- Mini-projets : `regles.md` n'arrive dans le dossier qu'après un « avant » lisible (`practices.ts`, `practice.rs`). Les dossiers déjà créés ne changent pas.
- Tableaux : une case fusionnée sur plusieurs rangées est recopiée sur chacune (`extract.ts`) ; à la relecture d'une page, sa date est gardée.
- Limite : les scores des sources jugées avant cette version ne sont pas recalculés tant que le choix ne change pas.
- Tests : `tables.test.ts`, `trust-choices.test.ts`, `app-db.test.ts`, `DatabaseNotice.test.tsx`, `practice.test.tsx`, `cargo test`.
