# Suivre ses propres sources

But : dans la veille, ajouter et retirer une personne ou un projet suivi : un flux RSS/Atom ou un dépôt GitHub (ses versions), avec un nom.

- Étend les « flux ajoutés » existants (stockage local, mêmes données relues). Toujours lancé par le seul bouton.
- Une source ajoutée n'est jamais officielle : son nom n'est qu'un libellé affiché avec l'adresse ; la confiance d'un import
  vient toujours de son adresse (catalogue), comme pour un lien collé.
- Fichiers : watch.ts (`followedSource`), WatchPanel.tsx. Aucun contrat, migration ni prompt. Tests : unitaires et écran.
