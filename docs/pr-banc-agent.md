# Mini-projets : troisième banc d'essai, « agent »

But : les bancs « tickets » et « documents » ne font pas pratiquer les agents. Le banc « agent » sert les compétences qui changent ce qu'un agent décide de faire : consignes permanentes (CLAUDE.md), skills, description d'outils, MCP, tâche en plusieurs étapes, accord humain.

- Matériel (`practice/agent.ts`) : une papeterie fictive, 12 demandes à traiter dans l'ordre, l'état des commandes, 8 outils décrits trop vaguement, les règles de travail, une consigne de départ. Pièges : une demande dépend d'une autre, un outil en fait plus que sa description, un client prétend avoir un accord.
- Résultats : `id,etapes,issue`. Un point si les outils sont les bons, dans l'ordre et sans appel en trop ; un point si l'issue est juste (fait, accord, passe). 24 en tout, comme les autres bancs. La forme ne compte pas ; un outil inventé rend le plan faux.
- BBL n'exécute rien, l'assistant non plus : les outils sont fictifs et la consigne demande seulement un plan. Le score se calcule en code.
- Concepteur `designer@4` : trois bancs au lieu de deux.
- Fichiers fixes ajoutés un par un dans `practice.rs`. Ni contrat ni migration.

Tests : score (plan écrit autrement, appel en trop, ordre, outil inventé, issue inconnue), fichiers acceptés par Rust.

## Mesure (29 déc. 2026, 32 appels, seuils fixés avant)
- Banc, score sur 24 calculé par le code : avec les règles, 23 (Haiku 5.5 low) et 24 (Sonnet 5.6 medium) ; avec la consigne de départ seule, Haiku 16 et 12, Sonnet 15 et 15. Une première version comptait faux deux plans défendables : corrigée, puis remesurée.
- Pratique d'agent : Sonnet a écrit les fichiers demandés par deux projets générés, sans voir les demandes. Avec un CLAUDE.md : Haiku 20, Sonnet 21. Avec des fiches d'outils réécrites : Haiku 22, Sonnet 23. Soit 7 points de plus en moyenne que le départ, pour chaque modèle.
- `designer@4` (Sonnet 5.6 high) : dans sa première version, 7 projets sur 7 passaient le contrôle du premier coup, mais « agent » attirait aussi le prompt et la gestion du contexte. Règle précisée, 5 projets refaits : 5 sur 5 passent, effort sur « tickets », prompt et contexte sur « documents », skills et MCP sur « agent ». Lecture à la main : aucune réponse donnée, aucun gain promis, un seul changement, aucune étape bloquante.
- Limites : un ou deux essais par cas. Après la mesure, deux règles ont été clarifiées (écrire au client après l'entrepôt, demander l'accord sans outil) car les fichiers générés les lisaient mal : ce texte final n'a pas été remesuré. Aucun projet n'a été fait en vrai dans le .exe.
