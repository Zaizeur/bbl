# Un arbitrage survit à la reprise de l'analyse

- **But** : corriger un bug trouvé par la revue de la V0.1, à la jonction entre la file (reprise après la limite d'abonnement) et l'arbitrage.
- **Bug** : la limite tombe au milieu du Juge de relations ; les contradictions déjà jugées s'affichent dans « À arbitrer » ; l'utilisateur tranche. À la reprise, toutes les paires étaient rejugées : l'affirmation écartée redevenait contestée et le choix était perdu. Même effet avec « Relancer » ou une app coupée.
- **Correction** (`packages/import/src/relations/apply.ts`) : une paire qui a déjà une relation en base n'est plus envoyée au Juge ; sa relation est réappliquée telle quelle, y compris « les deux sont vraies ». Une affirmation écartée ou obsolète du contenu n'est plus comparée.
- **Effet secondaire utile** : la reprise ne repaie plus ces paires. Celles jugées « sans rapport » ne laissent pas de trace et repassent.
- **Contrat, prompt, schéma SQL** : inchangés.
- **Tests** : reprise après « garder l'ancienne » et « les deux », coupure entre la relation et les statuts.
