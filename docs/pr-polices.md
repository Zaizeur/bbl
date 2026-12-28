# Polices embarquées

**But.** L'app nommait Inter et JetBrains Mono sans les fournir : sur un PC sans ces polices, elle retombait sur celles du système (la CSP interdit tout réseau).

**Fichiers.** `main.tsx` (import), `index.css` (familles), `tree/SkillGraph.tsx` (canvas), `public/licences/` (OFL 1.1, à distribuer avec les polices).

**Contrat touché.** Aucun.

**Tests.** `fonts.test.ts` : chaque famille du thème est importée et existe. Build vérifié : polices servies en fichiers, aucune en `data:` (refusé par la CSP).
