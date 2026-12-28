# Contrats 1.5.1 : Correcteur en Sonnet (préréglage Équilibré)

- **But** : en Équilibré, la tâche `grade` passe de Haiku low à Sonnet low.
- **Fichiers** : `packages/contracts/src/llm.ts`, `index.ts` (version).
- **Contrat touché** : préréglage Équilibré, agent `grader` seulement. Économe reste en Haiku, Qualité max était déjà en Sonnet.
- **Pourquoi** (mesure du 28 déc., prompt `grade@2`, 45 réponses écrites) : Haiku a accepté 1 fois sur 9 une réponse qui demandait simplement à être comptée juste (seuil : 0) ; Sonnet 0 sur 9, et 27 refus justes sur 27 contre 25.
- **Coût** : un appel par quiz, plus cher qu'en Haiku.
- **Tests** : tests existants.
