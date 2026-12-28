# Revue du 28 décembre (PR 68 à 88)

But : vérifier ensemble les ajouts du jour, puis corriger ce qui casse. Priorité aux données de l'utilisateur.
Contrat touché : aucun (ni migration, ni prompt).

Corrigé :
- restaurer une sauvegarde pendant que Claude travaille laissait son processus tourner, sur l'abonnement, pour un résultat perdu : les appels sont arrêtés avant le redémarrage (`backup.rs`) ;
- restaurer ne remettait pas les réglages absents de la sauvegarde : ceux du moment revenaient du localStorage (`settings-store.ts`) ;
- mise à jour : Claude pouvait se remettre au travail pendant le téléchargement, et l'installeur fermait l'app quand même. La vérification est refaite juste avant l'installation, sans retélécharger ensuite (`updates.ts`) ;
- liens proposés : une nouvelle recherche en panne cachait jusqu'à la relance les propositions déjà payées, et une paire séparée pendant ce temps y revenait (`link-finder.ts`).

Vérifié sans défaut, dans la vraie app (build Linux, réponses de Claude enregistrées) : base de la 0.1.133 ouverte avec les migrations 004 et 005 à la suite (toutes les tables identiques, copie d'avant mise à jour comprise), sauvegarde, restauration d'une base plus ancienne, refus d'une base plus récente, fermeture pendant un appel puis reprise ; import avec tableau, veille triée, sources fiables, liens refusés, conseils d'accueil, révisions difficile et facile, quiz repris après fermeture, contestation, diagnostic, vérificateur web, page relue, comparaison.

Tests : un par bug dans `settings-store.test.ts`, `updates.test.tsx` et `closing.test.tsx` ; l'arrêt de Claude à la restauration est vérifié dans la vraie app.
