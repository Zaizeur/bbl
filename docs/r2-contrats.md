# R2 — Contrats : « pourquoi ça te concerne », efforts xhigh et max

- **But** : conserver la phrase personnalisée de l'Extracteur, perdue jusqu'ici, et ouvrir les deux efforts les plus élevés de Claude Code.
- **Contrat touché** : oui, version 1.2.0. `KnowledgeItem.relevanceReason` (`string | null`) et `Effort` étendu à `xhigh` et `max`.
- **Fichiers** : `packages/contracts` (migration 002, `entities.ts`, `llm.ts`), `packages/import` (lecture et écriture du champ), `src-tauri/src/{lib,claude}.rs`, libellés dans `settings/agent-settings.ts`.
- **Migration** : `002_relevance_reason.sql` ajoute une colonne. La 001 n'est pas modifiée : une base déjà créée la refuserait si son contenu changeait. Les contenus déjà classés gardent `NULL`.
- **Efforts** : Très élevé (`xhigh`) et Maximal (`max`) deviennent sélectionnables par agent. Les préréglages ne changent pas. Si un modèle ne gère pas un niveau, Claude Code prend le niveau inférieur le plus proche.
- **Zéro affirmation** : déjà permis par la PR 15. Aucun minimum dans les contrats, rien à changer ; la phrase est enregistrée aussi dans ce cas.
- **Prompt** : inchangé (`extractor@2` demande déjà `why`).
- **Tests** : migration 002 sur une base déjà remplie, ligne SQL conforme au schéma Zod, efforts acceptés et refusés (TS et Rust), phrase enregistrée avec et sans affirmation, toutes les migrations embarquées dans l'app.
- **Suite** : afficher la phrase dans la liste des imports (R3).
