# Comparer des compétences voisines (V0.2)

- **But** : après une mesure sur le banc commun, voir ce que la voisine a donné, quand préférer l'une à l'autre, et quelle voisine essayer sur les mêmes tickets.
- **Existant** (PR 41) : tableau des mesures de tous les projets du même banc, voisines marquées.
- **Ajouts** : un verdict par voisine mesurée, calculé en code sur le score, les tokens et les secondes « après » (2 réponses d'écart sur 24 = pas de différence) ; « Pourquoi s'en servir » et « Pièges » repris des deux cours, passages sourcés et encore sûrs seulement ; jusqu'à 3 voisines (`neighbor`, `variant_of`) sans mesure, avec un bouton qui ouvre leur Atelier.
- **Pas d'appel à Claude, aucun prompt modifié** : le Concepteur choisit déjà le banc dès que la compétence peut y changer quelque chose (21 projets sur 24 mesurés). L'imposer donnerait des projets faux ; l'écran dit qu'un nouveau projet peut s'en passer.
- **Contrat touché** : aucun, aucune migration. BBL n'exécute toujours rien.
- **Fichiers** : `apps/desktop/src/practice/` (`compare.ts`, `practices.ts`, `PracticeView.tsx`).
- **Tests** : verdict, voisines proposées ou non, passages de cours écartés, écran.
