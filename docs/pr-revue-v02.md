# Revue de la V0.2 (PR 57 à 67)

But : vérifier ensemble veille, vérificateur web, diagnostic, capture, pages relues et comparaison, puis corriger ce qui casse.
Contrat touché : aucun (ni migration, ni prompt).

Corrigé :
- page relue : ses nouveaux passages gardaient la date de la première version, donc une affirmation plus ancienne qu'eux pouvait les rendre obsolètes. La date suit la page, ou devient inconnue (`import-source.ts`, `repo.ts`) ; ce que la page ne dit plus ne prend pas cette nouvelle date (`apply.ts`) ;
- supprimer un contenu ressuscitait l'affirmation qu'une page officielle avait démentie (Vérificateur web) (`delete.ts`) ;
- deux liens capturés à la suite étaient refusés ; si le premier était un post X, le second lien devenait le texte du post. Un lien par ligne = un import par lien (`runtime.ts`) ;
- un contenu capturé depuis un autre écran n'apparaissait dans la Boîte de réception qu'à la fin de son analyse (`runtime.ts`) ;
- veille : Google DeepMind envoie parfois son flux compressé sans qu'on le demande, il était illisible (`fetch.rs`, `gzip` de reqwest) ;
- « Vérificateur web désactivé dans les réglages », alors que les réglages ne le montraient pas (`agent-settings.ts`) ;
- le diagnostic était proposé au-dessus d'un cours masqué faute de source (`quizzes.ts`).

Tranché : une compétence acquise dont toutes les sources sont supprimées ou écartées repasse « en cours », avec l'explication dans l'arbre. Sa progression est gardée et revient avec une source (`tree-data.ts`, `TreeView.tsx`).

Tests : un par bug, sauf les deux derniers réglages d'affichage, et parcours rejoué dans la vraie app (build Linux, réponses de Claude enregistrées), sur une base créée par la 0.1.133.
