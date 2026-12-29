# Garder les exemples de code des pages importées

- **But** : l'import en « mode lecture » jetait les blocs de code des documentations (cadre défilant, onglets, bouton « copier » pris pour des éléments de page). Sur la page MCP « server concepts », 0 bloc gardé sur 15 : le cours « Écrire un serveur MCP » ne montrait aucun vrai schéma ni aucune vraie requête.
- **Trouvé comment** : `eval/parcours.test.ts` joue toute la chaîne (faits, compétence, cours, relecture, quiz, projet, vidéo) avec un vrai Claude sur des sources neuves. Quiz, analogies, schémas et projets tenaient ; ce maillon-là, non.
- **Fichiers** : `packages/import/src/extract.ts` (`unwrapCode` avant Readability), `import-source.ts` (date gardée quand seul le code est mieux lu), `code.test.ts`, `apps/desktop/src/eval/parcours.test.ts` (ignoré sans `BBL_SORTIE`).
- **Règles** : un cadre n'est retiré que s'il ne contient ni paragraphe ni plus de 80 caractères autour du code, et une phrase ou un titre qu'il contient reste à sa place ; un onglet caché est ignoré quand un voisin est affiché (même code dans un autre langage) ; les numéros de ligne partent ; le retrait des lignes est gardé, car en Python il porte le sens.
- **Auteur** (`author_course@3`) : quand une source donne du code, un prompt ou une commande, l'exemple du cours est ce texte recopié tel quel (3 à 15 lignes, coupures par « … »), et non sa description. `isCopied` prouve la copie ; un extrait qui recoupe un point périmé ou contesté est retiré ; le Vérificateur le relit seulement contre ces points.
- **Contrat, migration** : aucun changement.
- **Déjà importé** : une page suivie gagne ses exemples à la prochaine relecture, sans changer de date (sauf si la page en affiche une plus récente). Un cours déjà écrit ne change pas tant qu'on ne le réécrit pas.
- **Limites** : les autres onglets de langage ne sont pas lus ; le code numéroté par un tableau garde son ancienne forme ; une page sans balise `<pre>` n'est pas concernée.

## Mesure (29 déc., vrai Claude, Sonnet 5.6, seuils écrits avant)

- Import : page MCP 0 → 15 blocs sur 15, page RAG de Mistral 0 → 16 sur 16, aucune phrase perdue sur 15 pages.
- Mêmes dossiers, ancien puis nouveau prompt, sur 3 documentations (1 essai contre 2) :

| Par cours, en moyenne | @2 | @3 | Seuil |
|---|---|---|---|
| Extraits recopiés | 3,0 | 9,3 | 3, et 2 de plus que @2 |
| dont 3 lignes ou plus | 0,7 | 7,2 | 2 |
| Éléments signalés par le Vérificateur | 3,0 | 0,7 | pas plus d'1 de plus |
| Mots, hors exemples | 1 365 | 1 350 | 1 800 au plus |

- Page jamais vue (OpenAI, sorties structurées) : 10 extraits recopiés, 0 signalé. Deux compétences presque sans code : cours complets, exemples inventés annoncés comme tels.
- Relu à la main, sans second avis : aucun code inventé ou modifié dans les 9 cours. Une partie sur cinq du cours MCP perd encore son schéma au contrôle, avec les deux prompts.
