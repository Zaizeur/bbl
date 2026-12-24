# Relancer un import ou une analyse en échec

But : après trois échecs, une analyse restait « en attente » et un lien injoignable disparaissait, sans recours.

- `classer/classer.ts` : `listImports` signale `retry` ; `listFailedLinks` et `retryImport` (remise en file, essais à zéro).
- `classer/InboxView.tsx` : bouton « Relancer » ; les liens abandonnés sont listés en tête.
- Contrats, prompts, schéma SQL, Rust : inchangés.
- Tests : `classer/runtime.test.ts` (échec puis relance, double clic, contenu sans tâche, lien abandonné).
