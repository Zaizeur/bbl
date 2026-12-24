# Écran Sources : pages officielles des éditeurs (reste de PR20)

But : importer d'un clic une page officielle, sans veille automatique.

- `catalog.ts` : `pages` (libellé, adresse) par éditeur ; hôte `developer.meta.com` ajouté.
- `apps/desktop/src/sources/SourcesView.tsx` : catalogue et bouton « Importer » (même chemin que la Boîte de réception).
- Écran « Sources » de retour dans la barre latérale (Alt+6 ; Réglages passe en Alt+7).
- Contrats, schéma, prompts : inchangés.
- Tests : `catalog.test.ts`, `sources.test.tsx`.

Limite : réimporter une page déjà importée ne relit pas ses changements.
Suite : fiches de personnes et niveau « crédible » (PR suivante).
