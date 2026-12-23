# R3a — Chaîne Classer : tâche « classify » (WS3)

- **But** : relier extraction et jugement en une tâche rejouable que la file exécute après chaque import.
- **Fichiers** : `packages/import/src/pipeline.ts` (`classifyItem(itemId, deps)`), tests `pipeline.test.ts`.
- **Contrat touché** : aucun. Rend la forme de `HandlerResult` de la file (`done`, `rate_limited` + `resumeAt`, `failed`), confirmée avec le thread plateforme ; ne modifie ni `task-queue.ts` ni `claude.rs`.
- **Déroulé** : contenu `pending` → profil, arbre et confiance lus en base → Extracteur → enregistrement → Juge de relations. Un contenu déjà classé ne repasse que par le Juge (idempotent) ; doublon ou erreur → rien à faire.
- **Erreurs** : limite d'abonnement → `rate_limited` avec l'heure de reprise, rien d'écrit ; aucune citation valide → contenu `error`, tâche terminée ; agent désactivé ou panne → `failed` avec message en français.
- **Tests** : chaîne complète avec le FakeProvider, rejeu sans second appel à l'Extracteur, limite, aucune citation valide, contenu inconnu, Extracteur désactivé.
- **Suite** : enregistrer `classifyItem` comme gestionnaire `classify` dans l'app et enchaîner `importSource` → tâche `classify`, une fois la base SQLite de l'app et les correctifs de la file fusionnés.
