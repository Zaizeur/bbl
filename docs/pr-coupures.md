# Coupures et fusions : rien ne se perd

- **But** : corriger cinq bugs trouvés par la revue de la PR 40 dans du code déjà fusionné, chacun prouvé par un test qui échouait.
- **Fusion de compétences** (`tree/skill-edit.ts`) :
  - la destination garde son cours à l'écran ; le cours reçu ne s'affiche que si elle n'en a pas ;
  - un cours ou un mini-projet en attente suit la compétence fusionnée (un seul est gardé si les deux en attendent un) ;
  - la fusion est refusée tant que Claude écrit un cours ou un projet, ou relit un projet, pour la compétence qui disparaît, pour ne pas perdre un appel payé.
- **App coupée pendant une analyse** (`extractor/run.ts`, `pipeline.ts`) : la reprise rattache toutes les affirmations restées sans compétence, sans nouvel appel pour un rattrapage. Les affirmations d'un post remplacé par son fil ne sont pas touchées : l'utilisateur a pu les retirer de l'arbre.
- **Doublons** : une citation déjà connue est reconnue même entre guillemets ou suivie de « … », avec la même règle que le contrôle des citations (`bareQuote`).
- **Contrat, prompt, schéma SQL** : inchangés.
- **Tests** : coupure au premier et au troisième rattachement, rattrapage coupé, fil collé, citations habillées, fusions avec et sans cours, cours en attente ou en cours d'écriture.
