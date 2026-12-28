# Conseiller la prochaine compétence

- **But** : l'Accueil propose une à trois prochaines étapes (finir, réviser, commencer), chacune avec sa raison ; la fiche de l'Arbre montre le chemin de prérequis.
- **Fichiers** : `home/{advice.ts,HomeView.tsx}`, `tree/{path.ts,tree-data.ts,TreeView.tsx}`, `review/ReviewPanel.tsx`, `App.tsx`.
- **Contrat touché** : aucun. Aucune migration, aucun prompt, aucun appel à Claude.
- **Choix** : « acquise » = quiz et projet. Un prérequis sans cours possible (sans source utilisable, remplacé, obsolète) ne bloque pas.
- **Classement des nouveautés** : centres d'intérêt du profil, score de pertinence, niveau proche, nombre de compétences débloquées.
- **Limites** : le score date de l'analyse (un profil modifié ne le recalcule pas) ; un cours lu sans quiz ne compte pas comme commencé.
- **Tests** : ordre et raisons, prérequis, chemin, base réelle, Accueil et fiche.
