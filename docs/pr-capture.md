# Capture en un geste (Spec v2)

But : envoyer dans BBL un lien, un texte, une capture ou un PDF depuis n'importe quel écran, sans passer par la Boîte de réception.

- Gestes : Ctrl+I (Ctrl+K sert à la recherche) (ou bouton « Capturer »), Ctrl+V hors d'un champ de saisie, glisser-déposer sur la fenêtre.
- Les trois ouvrent la même fenêtre « Capturer » : rien n'est enregistré ni analysé avant le clic sur « Importer » (ou Ctrl+Entrée).
- Presse-papiers lu seulement au collage (événement `paste`), jamais à l'ouverture ni en arrière-plan.
- Le Ctrl+V d'une image sur la Boîte de réception garde son comportement (import direct, annoncé à l'écran).
- Fichiers : `apps/desktop/src/capture/`, `App.tsx`, `tauri.conf.json` (`dragDropEnabled: false`, sinon Windows bloque le glisser-déposer dans la page).
- Contrats, prompts, migrations, Rust : inchangés (import existant réutilisé).
- Tests : chaque geste, rien avant confirmation, échec (la saisie est gardée).
- Suite (PR séparée) : lien `bbl://ajouter?url=…` depuis un favori du navigateur.

## Lien `bbl://ajouter?url=…` (2e PR)

But : un favori du navigateur envoie la page ouverte à BBL.

- Rust : plugins Tauri `single-instance` (un second lancement rend la main à la fenêtre ouverte) et `deep-link` (schéma `bbl`, inscrit par l'installeur).
- N'importe quelle page web peut ouvrir un tel lien : seule une adresse http(s) est retenue et elle ne fait que préremplir « Capturer ».
- Favori à copier dans Réglages. Tests : lecture du lien (refus des autres schémas), préremplissage sans import.
- Contrats, prompts, migrations : inchangés.
