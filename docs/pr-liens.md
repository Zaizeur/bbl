# Relier les compétences

- **But** : un import crée des liens de prérequis et de voisinage entre sa compétence et celles déjà dans l'arbre (aujourd'hui : aucun hors fusion).
- **Fichiers** : `packages/import/src/extractor/{prompt,schema,run,links}.ts`, `pipeline.ts`.
- **Contrat touché** : aucun (table `skill_edge` existante). Prompt `extractor@2` → `extractor@4` (`@3` mesuré : 74 % de liens justes pour 80 % attendus, voisinages par simple thème).
- **Choix** : l'Extracteur propose les liens dans son appel actuel : aucun appel de plus, aucun nouvel agent. Il rend `links` (0 à 2), vers des compétences existantes seulement, dans les deux sens (`needed_first`, `builds_on_this`, `neighbor`) pour que l'ordre des imports ne compte pas.
- **Contrôles en code** : slug inconnu ou soi-même ignoré ; un seul lien par paire ; jamais de boucle de prérequis.
- **Limites** : les compétences déjà là ne sont reliées que quand un import les touche, ou les nomme depuis une autre.
- **Tests** : les deux sens, voisinage, slug inconnu, doublon, boucle, rejeu, rattrapage.
