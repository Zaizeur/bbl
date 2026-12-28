# Ne plus reposer un lien refusé

- **But** : un lien retiré à la main ou une proposition ignorée ne revient ni par un import, ni par « Proposer les liens manquants ».
- **Fichiers** : `packages/import/src/extractor/{links,propose}.ts`, `apps/desktop/src/tree/{link-finder.ts,LinkProposalsPanel.tsx,TreeView.tsx}`, `App.tsx`.
- **Contrat touché** : aucun (table `skill_link_refused` de la migration 005). Aucun prompt modifié : le tri se fait en code.
- **Choix** : le refus vaut pour la paire, quel que soit le type de lien. Reposer le lien à la main le lève.
- **Limite** : fusionner une compétence oublie ses refus ; ses liens, eux, suivent.
- **Tests** : import après retrait, refus levé, proposition refusée écartée, refus non enregistré, ajout puis retrait.
