# Choisir ses sources de confiance

**But.** « Je juge cette source fiable » (niveau B), ajouter ses propres sources ou personnes, retirer une personne du
catalogue, et reclasser ce qui est déjà importé. Seul l'éditeur d'un produit (A) peut rendre une affirmation obsolète.

**Clé d'une source.** Par chemin sur les hébergeurs partagés (`github.com/compte`, `x.com/compte`, `huggingface.co/…`,
`medium.com/…`, `dev.to/…`), sinon le site. Jamais YouTube (texte toujours collé), ni un forum, ni un texte collé.

**Contrat.** Aucune migration. Les choix sont des lignes de `source` (`kind='credible_catalog'`, `url='bbl:choice:<clé>'`,
nom dans `domain`), sans contenu rattaché. L'identité d'une source importée est dans son `url`
(`bbl:key:<clé>`, `bbl:person/mine:<nom>#<clé>`, `bbl:unkeyed`).

**Reclassement** (code seul, aucun appel à Claude) : source du contenu, « à tester » ↔ « à jour », corroboration refaite
ou défaite (jamais un arbitrage ni une vérification).

**Fichiers.** PR 1 : `packages/import` (`trust-choices.ts`, import, corroboration). PR 2 : écran Sources et Boîte de réception.
**Tests.** `packages/import/src/trust-choices.test.ts`.

**Limites.** Contenus d'avant cette PR : un post X ne peut pas être jugé fiable (rien ne le distingue d'un fil collé), le score de pertinence n'est pas recalculé,
le README d'un fork n'est pas reconnu.
