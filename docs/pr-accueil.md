# PR15 (Spec v2), seconde moitié — écran d'accueil

- **But** : l'accueil montre les alertes (rouge, orange), les révisions dues (jaune) et les 5 derniers imports.
- **Fichiers** : `apps/desktop/src/home/HomeView.tsx`, `App.tsx`.
- **Contrat touché** : aucun (lit l'arbre et la boîte de réception).
- **Choix** : sur une base vide, aucune alerte (l'arbre de démonstration n'est pas compté).
- **Limites** : chargé à l'ouverture de l'écran, sans rafraîchissement ; les lignes ne sont pas cliquables.
- **Tests** : base vide, alerte, révision et import.
