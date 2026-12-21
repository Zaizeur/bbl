# PR5 — File persistante, pause et reprise (WS1)

- **But** : traiter la limite Pro comme une panne prévisible, sans rien perdre.
- **Fichiers** : `apps/desktop/src/queue/task-queue.ts` (+ tests).
- **Contrat touché** : aucun ; utilise la table `task_queue` et les événements `queue.paused` / `queue.resumed` de la PR2.
- **Priorités** : correction (0) > cours (1) > quiz (2) > vidéo (3) > import et classement (4) ; `bump` remonte une tâche en tête.
- **Idempotence** : chaque gestionnaire écrit son résultat d'un coup ; au démarrage, `recover` rejoue les tâches restées « running ».
- **Limite Pro** : `rate_limited` remet la tâche en file sans compter l'essai et met la file en pause jusqu'à l'heure donnée par le CLI, sinon 15 min puis délai doublé (2 h max). Reprise automatique.
- **Plafond volontaire** : `capReached()` (calculé plus tard depuis `llm_call`) arrête la file tant qu'il est atteint.
- **Échecs** : 3 essais au plus, puis « failed ».
- **Tests** : 7 tests Vitest sur SQLite réel (node:sqlite).
- **Reste** : annulation d'un appel en cours (arrêt du processus `claude`), minuterie qui appelle `drain`, persistance de l'état de pause.
