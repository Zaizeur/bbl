# Contrôle d'accessibilité

**But.** Passer chaque écran à axe-core à chaque CI, et corriger les défauts de clavier, de libellés et de structure. Aucune refonte visuelle.

**Fichiers.** `a11y.test.tsx` (nouveau), `capture/Capture.tsx`, `tree/TreeView.tsx`, `onboarding/Onboarding.tsx`, `App.tsx`.

**Contrat touché.** Aucun.

**Corrigé.** La fenêtre de capture laissait Tab partir derrière elle et ne rendait pas le focus ; son rôle `dialog` était posé sur un formulaire. Titres de l'arbre qui sautaient un niveau. Premier lancement sans zone principale. Trois panneaux de la Leçon avaient la même clé React.

**Tests.** `a11y.test.tsx` : les 7 écrans avec une base de démo, leçon et atelier d'une compétence, arbre, capture, premier lancement.

**Limite.** jsdom ne calcule pas les styles : le contraste n'est pas dans la CI. Vérifié une fois le 28 décembre dans Chromium (build réel, base de démo, fond le plus clair) : aucun défaut relevé, hors éléments qu'axe ne sait pas mesurer (symboles, éléments masqués).
