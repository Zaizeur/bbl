# Supprimer un contenu importé ; compétence : bouton plus clair

But : retirer de la bibliothèque un article, PDF, texte ou lien en échec, sans laisser de trace qui enseigne encore.
La suppression d'une compétence existait déjà (« Retirer de l'arbre ») : le bouton devient « Supprimer la compétence ».

Fichiers : `apps/desktop/src/classer/delete.ts` (logique), `InboxView.tsx` (bouton et confirmation), `runtime.ts`.
Contrat touché : aucun (ni migration, ni prompt).

Règles :
- refusé tant que Claude analyse ce contenu ;
- ses affirmations, relations, journal et tâches partent avec lui ;
- ce qu'il avait rendu obsolète, écarté ou contesté retrouve son statut ;
- une compétence qu'il laisse vide et sans cours, projet ni progression disparaît ; les autres restent
  (cours, projets et vidéos masquent déjà les passages dont la preuve n'est plus là).

Tests : `delete.test.ts` (base réelle en mémoire, clés étrangères actives), `InboxView.test.tsx`.
