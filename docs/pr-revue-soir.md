# Revue des ajouts du 24 décembre (PR 46 à 56)

But : vérifier ensemble liens, relecture, vidéos, réponses écrites, suppressions et images, puis corriger ce qui casse.
Contrat touché : aucun (ni migration, ni prompt).

Corrigé :
- un passage, une question ou une scène appuyés seulement sur un extrait restaient affichés après la suppression de leur source (`lessons.ts`) ;
- supprimer le contenu qui avait gagné un arbitrage laissait l'affirmation d'en face écartée pour toujours (`delete.ts`) ; elle le reste si un autre contenu la contredit encore ;
- supprimer un contenu pendant que le Juge y compare un autre faisait échouer l'analyse et repayer les paires (`apply.ts`) ;
- une compétence supprimée pendant l'écriture de son cours payait quand même la relecture (`lessons.ts`) ;
- un cours sans plus aucune source montrait des dizaines de « Passage masqué » entre des analogies : une ligne par section, et un cours sans rien de sûr est masqué (`LessonView.tsx`).

Tests : `delete.test.ts`, `lesson.test.tsx`, `relations.test.ts`. Parcours rejoué dans la vraie app (build Linux, réponses de Claude enregistrées), sur une base créée par la version de la PR 45.
