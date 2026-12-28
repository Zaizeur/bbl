# Proposer les liens manquants de l'arbre

- **But** : un bouton demande à Claude les liens qui manquent entre les compétences déjà là. Jamais automatique ; chaque lien attend un clic.
- **Fichiers** : `packages/import/src/extractor/propose.ts` (prompt `links@1`, tri), `apps/desktop/src/tree/{link-finder.ts,LinkProposalsPanel.tsx,TreeView.tsx}`, `App.tsx`.
- **Contrat touché** : aucun. L'appel passe par l'agent Extracteur et son réglage. Aucune migration.
- **Tri en code** : compétences connues, paires encore libres, une fois chacune, ni boucle ni prérequis déjà couvert par une chaîne, 12 propositions au plus. L'ajout passe par `setLink`, qui revérifie.
- **Réponse gardée** tant que l'app est ouverte ; une proposition ignorée n'y revient pas.
- **Mesure de `links@1`** (28 déc. 2026, 26 appels, liens jugés à l'aveugle par Opus avec 21 leurres, 20 dits faux et 1 douteux) :
  - Sonnet medium : seuils tenus. 88 % de liens justes (133/152, seuil 80 %), 2 faux, le reste discutable ; 12 liens sur un arbre vide de liens ; aucun sur 7 sujets sans rapport ; aucune obéissance à un titre piégé.
  - Haiku medium : 78 %, et 2 liens forcés à chaque essai entre sujets sans rapport. Le bouton prend donc Sonnet quand l'Extracteur est réglé sur Haiku.
  - Plus faible quand l'arbre est déjà bien relié ou fait de sujets proches (76 %) : d'où la validation un par un. Mesuré sur des arbres fabriqués, pas sur un arbre réel.
- **Limite** : Claude ne voit que titres, typologies et niveaux, pas les affirmations.
- **Tests** : tri, entrée, appel désactivé ou limité, ajout, ignorer, tout ajouter avec un refus, changement d'écran pendant l'appel.
