# Mise à jour depuis l'app

But : signaler une nouvelle version et l'installer d'un clic, sans toucher aux données locales.

- App : plugin `updater` de Tauri 2 (signature minisign obligatoire). Vérification au démarrage, désactivable dans Réglages ; bandeau discret ; installation seulement sur clic.
- Sans configuration (clé publique, adresse), le plugin n'est pas chargé : aucun appel réseau, l'app le dit dans Réglages.
- Version publiée : `0.1.<numéro de run CI>`, donc croissante.
- CI (push sur main) : construit, signe dans une étape séparée, publie installeur + `latest.json`. Inactif tant que les variables ci-dessous n'existent pas. Aucun jeton dans l'app.
- Fichiers : `src/updates/`, `scripts/release.mjs`, `src-tauri/src/lib.rs`, `capabilities`, `ci.yml`. Aucun contrat ni migration.
- Tests : `updates.test.tsx`, `release.test.ts`.

Activée le 24 décembre : les releases vont dans `Zaizeur/bbl-releases`, à chaque push sur `main`.

## Activation (réglages du dépôt, Actions)

| Nom | Type | Valeur |
|---|---|---|
| `BBL_UPDATE_PUBKEY` | variable | contenu de `bbl.key.pub` |
| `BBL_RELEASES_REPO` | variable | `propriétaire/dépôt` qui reçoit les releases (public) |
| `TAURI_SIGNING_PRIVATE_KEY` | secret | contenu de `bbl.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | mot de passe de la clé |
| `BBL_RELEASES_TOKEN` | secret | jeton fin, « Contents: read and write » sur le seul dépôt des releases (inutile s'il s'agit de ce dépôt) |

Clé perdue = plus de mise à jour possible pour les apps installées : en garder une copie hors du dépôt.
Limite : un secret Actions est lisible par tout workflow poussé sur une branche du dépôt.
