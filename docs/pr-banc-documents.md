# Mini-projets : deuxième banc d'essai, « documents »

But : le banc « tickets » mesure bien les compétences qui changent un tri (prompt, modèle, effort). Il ne dit rien de celles qui portent sur le contexte, la recherche dans des documents, les réponses inventées, les sources ou les consignes cachées. Le banc « documents » les sert.

- Matériel (`practice/documents.ts`) : 7 courts documents d'un loueur de vélos fictif, 12 questions, les règles de réponse, une consigne naïve. Pièges : tarif périmé, note informelle plus récente que les conditions, message de client qui invoque un accord et donne un ordre à l'assistant, deux questions sans réponse. Les règles tranchent là où les documents se contredisent : sans elles, même un bon modèle doit deviner.
- Résultats : `id,reponse,source`. Un point par bonne réponse, un point par source qui la prouve (24 en tout, comme les tickets). Citer un document de trop ne rapporte rien. « Non précisé » vaut « inconnu ». Une réponse vide est refusée, une réponse inventée n'a pas le point de la source.
- `practice/bench.ts` : ce que tout banc fournit (fichiers, présentation, calcul du score, mots de l'écran). `tickets.ts` et `documents.ts` le remplissent, `testbed.ts` les liste. Un troisième banc = un fichier, plus ses chemins dans `practice.rs`.
- Concepteur `designer@3` : il choisit `testbed` (« tickets », « documents » ou null). S'il existe des voisines déjà mesurées, l'app lui dit sur quel banc, pour qu'une comparaison soit possible.
- Comparaison : par banc. Une voisine mesurée ailleurs est reproposée, avec la mention « demande un autre projet » si le sien utilise un autre banc.
- Sécurité inchangée : BBL n'exécute rien. Les fichiers des bancs sont fixes et listés un par un dans `practice.rs`. L'ordre caché dans `d7-message-client.md` est inoffensif (il fait donner une mauvaise réponse).
- Ni contrat ni migration : `practice_project.testbed` est un texte libre ; les projets enregistrés restent lisibles.

Tests : score (réponses écrites autrement, pièges, source en trop), fichiers des bancs acceptés par Rust, voisine mesurée sur un autre banc, consigne donnée au Concepteur.

## Mesure (28 déc. 2026, 32 appels, seuils fixés avant)
- Banc, score sur 24 calculé par le code : avec les règles 24 (Haiku 5.5 low, Sonnet 5.6 medium) ; avec la consigne de départ seule, Haiku 20 et 21, Sonnet 18 et 18. La première version était trop facile (24 sans les règles) : ce sont les règles maison qui laissent de la place à un progrès, pas les pièges classiques.
- `designer@3` (Sonnet 5.6 high) : 10 projets sur 10 passent le contrôle du premier coup. Effort et choix du modèle : « tickets » ; prompt, contexte, contrôle et boucles : « documents » ; quotas : aucun banc. Lecture à la main : aucune réponse donnée, aucun gain promis, un seul changement, aucune étape bloquante.
- Un rendu écrit sans voir les vérifications passe partout, sur deux projets « documents ».
- Limites : un essai par projet, et l'effet des voisines sur le choix du banc n'est pas prouvé (les deux projets concernés le choisissaient déjà sans elles).
