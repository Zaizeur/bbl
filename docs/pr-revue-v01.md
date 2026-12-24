# Revue V0.1 : jonctions entre quiz, projet, fusion et réglages

- **But** : corriger ce que la revue de la V0.1 a trouvé en jouant tout le parcours dans l'app (import, cours, quiz, projet, révision, arbitrage).
- **Quiz d'un cours reçu d'une fusion** (`quiz/`) : le réussir validait l'étape quiz de la compétence élargie, alors que ce cours n'en couvre qu'une partie. Il faut maintenant mettre le cours à jour d'abord ; l'écran le dit.
- **Fusion pendant l'écriture d'un quiz** (`tree/skill-edit.ts`) : refusée, comme pour un cours ou un projet, pour ne pas perdre un appel payé.
- **Fin de quiz et de projet** : le message disait toujours « il reste le projet » (ou « avec un quiz réussi »), même une fois l'autre étape faite. Il lit maintenant la maîtrise (`passedSteps`).
- **Profil** : l'accueil promet qu'il se modifie dans les Réglages, ce qui n'existait pas. Le formulaire est partagé (`ProfileForm`) et enregistré dans `user_profile`, que lisent les agents.
- **Écrans et textes** : l'écran Sources, vide, est retiré jusqu'au catalogue ; l'accueil envoie vers la boîte de réception ; la vidéo n'est plus annoncée ; seuls les 5 agents appelés sont réglables.
- **Limite d'abonnement** : l'heure de reprise donne le jour quand ce n'est pas aujourd'hui.
- **Contrat, prompt, schéma SQL** : inchangés.
- **Tests** : fusion puis quiz, fusion pendant un quiz, messages selon la maîtrise, profil modifié, agents affichés, heure de reprise.
