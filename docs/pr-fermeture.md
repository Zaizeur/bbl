# Fermer l'app : rien de payé ne se perd

- **But** : fermer BBL ne doit ni jeter ce qui a été payé à Claude ou saisi, ni laisser Claude travailler pour rien.
- **Prévenir** (`src-tauri/lib.rs`) : si un appel est en cours, la fermeture demande confirmation. Confirmée, les appels sont arrêtés (sous Windows ils continueraient seuls), et leurs tâches, restées « running », sont rejouées à l'ouverture.
- **Mise à jour** (`updates.ts`) : l'installation, qui ferme l'app sans prévenir, attend que Claude ait fini.
- **Cours** : le texte écrit est gardé dans la tâche avant sa relecture (pause d'abonnement comprise) ; l'Auteur n'est plus repayé.
- **Quiz** : réponses et raisonnements en cours sont gardés dans la base, puis effacés à la correction.
- **Vérificateur web** (une semaine) et **liens proposés** : la réponse reçue est gardée.
- **Déjà sûr** : les autres tâches sont en file et rejouées ; un résultat déjà enregistré n'est pas repayé ; les fichiers d'un projet sont sur le disque.
- **Laissé** : texte pas encore envoyé (import, capture, contestation), réponses d'une révision ou d'un diagnostic pas encore validées (gratuits à refaire).
- **Contrat, prompt, migration** : inchangés (`app_setting`, clés `keep.…`).
- **Tests** : `closing.test.tsx` (une perte prouvée par test), mise à jour pendant un appel, arrêt des appels en Rust.
