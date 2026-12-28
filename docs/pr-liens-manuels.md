# Relier à la main les compétences de l'arbre

- **But** : ajouter, corriger et retirer un prérequis ou un voisinage depuis la fiche d'une compétence (avant : seuls les imports reliaient).
- **Fichiers** : `packages/import/src/extractor/links.ts` (`setLink`), `apps/desktop/src/tree/{SkillLinks,TreeView}.tsx`, `App.tsx`.
- **Contrat touché** : aucun (table `skill_edge`). Aucun prompt.
- **Choix** : un seul lien par paire ; en poser un autre le remplace. Boucle de prérequis refusée. Retrait sans confirmation : le lien se repose en deux clics.
- **Limite** : un lien retiré peut être reproposé par un import ultérieur (rien ne mémorise le refus).
- **Tests** : pose, inversion, type, retrait, boucle, soi-même, compétence disparue, parcours dans la fiche.
