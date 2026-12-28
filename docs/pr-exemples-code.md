# Garder les exemples de code des pages importées

- **But** : l'import en « mode lecture » jetait les blocs de code des documentations (cadre défilant, onglets, bouton « copier » pris pour des éléments de page). Sur la page MCP « server concepts », 0 bloc gardé sur 15 : le cours « Écrire un serveur MCP » ne montrait aucun vrai schéma ni aucune vraie requête.
- **Trouvé comment** : `eval/parcours.test.ts` joue toute la chaîne (faits, compétence, cours, relecture, quiz, projet, vidéo) avec un vrai Claude sur des sources neuves. Quiz, analogies, schémas et projets tenaient ; ce maillon-là, non.
- **Fichiers** : `packages/import/src/extract.ts` (`unwrapCode` avant Readability), `import-source.ts` (date gardée quand seul le code est mieux lu), `code.test.ts`, `apps/desktop/src/eval/parcours.test.ts` (ignoré sans `BBL_SORTIE`).
- **Règles** : un cadre n'est retiré que s'il ne contient ni paragraphe ni plus de 80 caractères autour du code, et une phrase ou un titre qu'il contient reste à sa place ; un onglet caché est ignoré quand un voisin est affiché (même code dans un autre langage) ; les numéros de ligne partent ; le retrait des lignes est gardé, car en Python il porte le sens.
- **Contrat, prompt, migration** : aucun changement.
- **Déjà importé** : une page suivie gagne ses exemples à la prochaine relecture, sans changer de date (sauf si la page en affiche une plus récente).
- **Limites** : les autres onglets de langage ne sont pas lus ; le code numéroté par un tableau garde son ancienne forme ; une page sans balise `<pre>` n'est pas concernée.
