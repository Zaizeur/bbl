# PR6 — Design tokens et coque (WS1)

- **But** : poser le design system sombre en verre dépoli et la navigation entre les 7 écrans de la V1.
- **Fichiers** : `src/index.css` (jetons Tailwind 4 `@theme`, verre niveaux 1 et 2, halos, focus, mouvement), `src/ui/Diode.tsx`, `src/ui/GlassPanel.tsx`, `src/shell/` (écrans, coque).
- **Contrat touché** : aucun (utilise le type `Diode`).
- **Accessibilité** : chaque diode a un libellé et un symbole (○ ◐ ✓ ◷ ? ✕) ; navigation Alt+1…7 ; focus visible ; « Réduire la transparence » via `data-reduce-transparency` ; aucun mouvement si `prefers-reduced-motion`.
- **Tests** : 7 écrans en français, navigation au clic et au clavier, diode lisible sans couleur.
- **Reste** : polices Inter et JetBrains Mono embarquées, palette Ctrl+K, Radix UI pour les menus et modales, contraste vérifié par axe-core en CI.
