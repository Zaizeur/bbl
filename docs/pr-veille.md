# Veille à la demande (V2 de la spec) : bouton « Lancer la veille »

But : lister les nouveautés des sources choisies, sans rien importer ni appeler Claude ; la personne coche ce qu'elle importe.

- `packages/import/src/watch.ts` : sources proposées, lecture RSS, Atom et versions GitHub (API), préfiltre en code
  (30 jours, 8 par source, ni pré-version, ni déjà importé, ni YouTube ou PDF).
- `apps/desktop/src/sources/WatchPanel.tsx` : choix des sources, ajout d'un flux, bouton, sélection, coût annoncé avant import.
- `classer/runtime.ts` : `watch()` ; l'import passe par le chemin existant (mêmes niveaux de confiance).
- Jamais automatique : seul le bouton interroge les sources. Choix gardés dans `localStorage`.
- Contrats, schéma, prompts, Rust : inchangés.
- Tests : `watch.test.ts`, `watch-panel.test.tsx`.

Limites : un élément sans date est écarté ; Anthropic est suivi par les versions de Claude Code, faute de flux vérifié.
