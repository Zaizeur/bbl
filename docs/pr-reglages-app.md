# Réglages et accueil dans SQLite

**But.** Garder avec la base ce qui n'était que dans le localStorage de la webview : accueil et profil, réglages des agents, choix de veille, vérification des mises à jour.

**Fichiers.** `db/settings-store.ts` (nouveau), `main.tsx` (lecture avant le premier rendu), les quatre modules qui lisaient le localStorage.

**Contrat touché.** Aucun nouveau : table `app_setting` de la migration 004.

**Reprise.** Au premier lancement, chaque réglage déjà enregistré est copié dans la base. La base fait foi, sauf pour une saisie dont l'écriture n'a pas abouti, reprise au lancement suivant ; le localStorage reste une copie pour une ancienne version ou une base illisible.

**Tests.** `db/settings-store.test.ts` : reprise, priorité de la base, fonctionnement sans base.
