# Installeur Windows d'essai

**But** : essayer BBL à la main sur Windows (import d'un lien et d'un PDF), sans rien publier.

**Fichiers** : `.github/workflows/ci.yml`. Aucun contrat ni prompt touché.

**Comment** : le job `tauri-windows` construit l'installeur NSIS (`tauri build`, déjà configuré dans
`tauri.conf.json` : installation pour l'utilisateur courant, en français) et le joint au run
sous l'artefact `bbl-windows-installeur`, gardé 30 jours. Pas de release, pas de signature :
Windows SmartScreen avertira au premier lancement.

**Test** : la CI de la PR doit produire l'artefact (`if-no-files-found: error`).
