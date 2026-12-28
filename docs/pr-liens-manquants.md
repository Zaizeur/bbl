# Proposer les liens manquants de l'arbre

- **But** : un bouton demande à Claude les liens qui manquent entre les compétences déjà là. Jamais automatique ; chaque lien attend un clic.
- **Fichiers** : `packages/import/src/extractor/propose.ts` (prompt `links@1`, tri), `apps/desktop/src/tree/{link-finder.ts,LinkProposalsPanel.tsx,TreeView.tsx}`, `App.tsx`.
- **Contrat touché** : aucun. L'appel passe par l'agent Extracteur et son réglage. Aucune migration.
- **Tri en code** : compétences connues, paires encore libres, une fois chacune, ni boucle ni prérequis déjà couvert par une chaîne, 12 propositions au plus. L'ajout passe par `setLink`, qui revérifie.
- **Réponse gardée** tant que l'app est ouverte ; une proposition ignorée n'y revient pas.
- **Limite** : Claude ne voit que titres, typologies et niveaux, pas les affirmations.
- **Tests** : tri, entrée, appel désactivé ou limité, ajout, ignorer, tout ajouter avec un refus, changement d'écran pendant l'appel.
