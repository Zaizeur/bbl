# Mini-projets : troisième banc d'essai, « agent »

But : les bancs « tickets » et « documents » ne font pas pratiquer les agents. Le banc « agent » sert les compétences qui changent ce qu'un agent décide de faire : consignes permanentes (CLAUDE.md), skills, description d'outils, MCP, tâche en plusieurs étapes, accord humain.

- Matériel (`practice/agent.ts`) : une papeterie fictive, 12 demandes à traiter dans l'ordre, l'état des commandes, 8 outils décrits trop vaguement, les règles de travail, une consigne de départ. Pièges : une demande dépend d'une autre, un outil en fait plus que sa description, un client prétend avoir un accord.
- Résultats : `id,etapes,issue`. Un point si les outils sont les bons, dans l'ordre et sans appel en trop ; un point si l'issue est juste (fait, accord, passe). 24 en tout, comme les autres bancs. La forme ne compte pas ; un outil inventé rend le plan faux.
- BBL n'exécute rien, l'assistant non plus : les outils sont fictifs et la consigne demande seulement un plan. Le score se calcule en code.
- Concepteur `designer@4` : trois bancs au lieu de deux.
- Fichiers fixes ajoutés un par un dans `practice.rs`. Ni contrat ni migration.

Tests : score (plan écrit autrement, appel en trop, ordre, outil inventé, issue inconnue), fichiers acceptés par Rust.

## Mesure : à faire
Aucun appel n'a abouti (limite d'usage atteinte la nuit du 28 au 29 déc.). Ne pas fusionner avant : 8 appels pour le banc, 7 pour `designer@4`, 4 à 6 pour la pratique, 32 au plus. Retirer `mesure-tmp/` avant la fusion.
