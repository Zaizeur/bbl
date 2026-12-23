# PR14 (Spec v2) — Arbre de compétences avec diodes (WS2)

- **But** : écran Arbre : graphe sigma.js, arêtes (prérequis, voisin, remplace, variante), voisinage mis en avant, anneau = typologie, centre = diode (avec symbole), filtres par état.
- **Fichiers** : `apps/desktop/src/tree/` (`tree-data.ts` lecture et démo, `layout.ts`, `SkillGraph.tsx`, `TreeView.tsx`), `App.tsx`.
- **Contrat touché** : aucun (lit `skill`, `skill_edge`, `skill_claim`, `mastery`, `review_card` ; `computeDiode`).
- **Choix** : arbre vide → arbre de démonstration construit en mémoire (rien n'est écrit dans la base). Sans FSRS (à venir), « à réviser » = une carte dont l'échéance est passée. Une liste accessible au clavier double le graphe.
- **Limites** : rien ne crée encore de compétences à partir des imports ; pas d'impulsion lumineuse au passage au vert ; pas de zones de couleur par typologie.
- **Tests** : lecture de la base (les 6 diodes), arbre vide → démo, mise en page déterministe, filtres et voisinage dans l'écran.
