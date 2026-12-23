# PR8 — Onboarding (WS1)

- **But** : premier lancement en 4 étapes, en français : Bienvenue, Abonnement Claude, Profil, Premier import.
- **Fichiers** : `src/onboarding/` (écran + état), `App.tsx` (affiche l'onboarding tant qu'il n'est pas terminé).
- **Contrat touché** : aucun (utilise `UserProfile` ; typologies depuis `@bbl/demo`).
- **Claude Code** : vérifié via `ClaudeCodeProvider.status()` (commande `claude_status`) ; s'il manque ou n'est pas connecté, procédure en 3 étapes, « Vérifier à nouveau » ou « Essayer en mode démo ». BBL ne voit jamais d'identifiant.
- **Profil déclaratif** : typologies (au moins une), niveau, outils, objectif en une phrase ; validé par Zod, stocké localement.
- **Tests** : parcours connecté, parcours sans Claude Code (réessai + démo), état stocké invalide, affichage au premier lancement.
- **Reste** : chargement de la base de démo en mode démo (quand SQLite sera branché côté app), édition du profil dans Réglages, lien direct vers l'écran Sources.
