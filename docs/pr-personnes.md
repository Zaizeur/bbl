# Personnes du catalogue : niveau « crédible » (reste de PR20)

But : un contenu venant d'une personne reconnue est classé B, et sa fiche est lisible dans l'écran Sources.

- `people.ts` : fiches (nom, rôle, éditeur, justification, page qui le prouve, sites, GitHub, X), vérifiées le 24 déc. 2026.
- Reconnaissance : hôte exact du site, propriétaire du dépôt GitHub, auteur X donné par oEmbed. Jamais un texte collé ni le compte écrit dans le lien.
- Ni issues, ni commentaires, ni README de fork. Un fil collé sur un post reconnu perd le niveau B ; un post X à lien raccourci ne compte pas comme indépendant d'un autre post.
- Une source par personne (`source.url` = `bbl:person/<id>`), niveau B, sans produit. Contrats et schéma inchangés.
- Corroboration : entre deux personnes, l'indépendance se juge sur la personne, pas sur le domaine (x.com).
- Tests : `people.test.ts`, `platforms.test.ts`, `arbitrate.test.ts`, `sources.test.tsx`.

Limites : liste d'environ 25 personnes (la spec en vise 50), à relire avant la V1 ; ajout et retrait par l'utilisateur non faits ;
contenus déjà importés non reclassés ; un article invité sur le site d'une personne est classé comme le sien.
