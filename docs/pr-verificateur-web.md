# Vérificateur web (`web_verify@1`)

- **But** : depuis « À arbitrer », chercher une source officielle qui tranche une contradiction, à la demande seulement.
- **Fichiers** : `packages/import/src/verify/`, `relations/arbitrate.ts`, `apps/desktop/src/classer/{VerificationBlock,ArbitrationPanel,runtime}`.
- **Contrat** : celui de `docs/pr-web-contrat.md` (1.4.0). Aucune migration.
- **Appel** : agent `web_verifier` (sonnet low), WebSearch et WebFetch limités aux hôtes des éditeurs des produits en cause.
- **Contrôles en code** : page `https` d'un éditeur qui fait autorité sur l'affirmation écartée, relue par l'app, citation de 25 caractères au moins présente mot pour mot. Sinon, aucun verdict.
- **Rien ne change sans « Appliquer ce verdict »**. L'ancienne démentie passe « obsolete », une nouvelle démentie « rejected ». Preuve gardée sur la relation, annulable.
- **Limites** : une page construite en JavaScript ne se relit pas (verdict refusé) ; la réponse est oubliée à la fermeture de l'app ; produit sans éditeur au catalogue, aucun appel.
- **Tests** : contrôles de la réponse, application et annulation, écran.
