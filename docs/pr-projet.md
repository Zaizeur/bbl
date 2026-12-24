# Mini-projets guidés (PR16 et PR17 de la Spec v2, version simple)

- **But** : depuis une compétence, un projet de 30 à 90 minutes en 3 à 6 étapes, vérifié par du code puis relu par Claude. Projet validé + quiz réussi = compétence acquise.
- **Fichiers** : `apps/desktop/src/practice/` (`project.ts` format et contrôle, `checks.ts` vérifications, `testbed.ts` banc d'essai, `prompt.ts`, `review.ts`, `practices.ts` file et base, `PracticeView.tsx`), `src-tauri/src/practice.rs` ; branchements dans `runtime.ts`, `App.tsx`, `TreeView.tsx`, `skill-edit.ts`.
- **Contrat touché** : oui, 1.3.0. Migration 003 (`practice_project`, `practice_run`), commandes `practice_create`, `practice_read`, `practice_open`. `run_command` et `open_in_editor`, jamais codées, sont retirées.
- **Prompts** : nouveaux, `designer@2` (un appel, plus un de correction si le contrôle échoue) et `reviewer@1` (un appel par relecture).
- **Longueur** : l'app ignore les minimums de mots du Concepteur et refuse seulement une partie ou un fichier vide. « Aucun. » peut être une bonne réponse ; le fond revient au Relecteur.

## Sécurité : BBL n'exécute rien
La Spec v2 prévoyait une liste blanche (`npm`, `node`, `python`…). Elle est abandonnée : `npm test` ou `node x.js` exécutent du code arbitraire, donc la liste ne protège pas d'un projet écrit par un modèle qui a lu des sources externes.
- Le modèle choisit parmi 4 vérifications codées dans l'app (texte, sections, JSON, tableau) et en remplit les champs. Ni commande, ni script, ni expression régulière.
- Un mot cherché accepte une terminaison en plus dès 4 lettres (« token » → « tokens »). Une vérification du modèle sur les tris mesurés est retirée : l'app les vérifie déjà.
- L'utilisateur choisit l'emplacement dans la fenêtre de Windows, ouverte par Rust. BBL y crée un sous-dossier neuf. La webview ne donne jamais de chemin absolu : un identifiant de projet et des noms relatifs, contrôlés en Rust (`..`, liens symboliques, noms réservés, taille).
- Fichiers de départ écrits par le modèle : dans `depart/` seulement, en `.md`, `.txt` ou `.csv`, avec des noms simples. Un éditeur ou un agent n'y cherche ni réglage ni consigne (`CLAUDE.md`, `AGENTS.md`, `CMakeLists.txt`… refusés).
- Le champ « commande » n'est montré que s'il figure mot pour mot dans le dossier. Ailleurs dans les textes, une commande destructrice ou une adresse http inconnue du dossier fait refuser le projet : c'est un filet, pas une garantie.
- Limite : l'utilisateur lance lui-même ce qu'il écrit, et ses fichiers partent à Claude pour la relecture. L'écran dit les deux et nomme les fichiers envoyés.

## Validation
- **Contrôle du projet (code)** : la solution de référence passe toutes les vérifications ; chaque étape en a au moins une qui échoue sur le dossier de départ ; les preuves existent dans le dossier de connaissances.
- **Banc d'essai commun** : 12 tickets de support à trier, corrigé connu de l'app seule. On mesure avant et après la technique ; l'app calcule les scores. Même matériel pour toutes les compétences, d'où la comparaison. Un gain n'est pas exigé : une technique qui n'aide pas est un résultat.
- **Relecture** : grille du projet notée de 1 à 5, avec un extrait des fichiers, contrôlé mot pour mot, pour chaque note de 4 ou 5. Moyenne d'au moins 4 et aucune note sous 3, calculées en code.
- **Hors périmètre** : autres bancs, historique détaillé, habillage.
- **Tests** : chaque vérification, contrôle du projet, banc, chemins (TS et Rust), file, relecture inutilisable, fusion et retrait, écran.
