# Auteur : cours écrits (PR12 de la Spec v2, version simple)

- **But** : depuis une compétence de l'arbre, générer un cours écrit en français, l'enregistrer et l'afficher dans l'écran Leçon.
- **Fichiers** : `apps/desktop/src/lesson/` (`course.ts` format, `dossier.ts` dossier de connaissances, `prompt.ts`, `author.ts` appel et contrôle en code, `lessons.ts` file et base, `LessonView.tsx`) ; branchements dans `classer/runtime.ts`, `App.tsx`, `AppShell.tsx`, `TreeView.tsx`.
- **Contrat touché** : aucun. Table `lesson` et tâche `lesson` existantes ; le format JSON de `lesson.course` vit dans `course.ts`.
- **Prompt** : nouveau, `author_course@2`. Un cours = un appel.
- **Dossier** : affirmations sûres (`current`, `to_test`) avec leur citation, puis le texte de leurs sources (60 000 caractères partagés), puis la liste des points à ne pas affirmer (contestés, obsolètes, écartés).
- **Preuves** : chaque passage cite des affirmations (A1…) ou un extrait mot pour mot. Le code retire un passage dont aucune preuve ne tient, ou dont l'extrait recoupe un point à ne pas affirmer. Un passage sans preuve reste, marqué « Sans source ». Plus d'un tiers de passages retirés : le cours est refusé.
- **Schémas et analogies** : chaque partie du concept a une analogie de la vie courante, avec sa limite, et un schéma. Le modèle décrit le schéma en données (6 formes, icônes fermées) et l'app le dessine (`FigureView.tsx`) : ni image, ni SVG, ni code venus du modèle. Un schéma sans preuve, ou dont un chiffre ne figure pas dans sa preuve, est retiré (un nom de version lu dans un titre du dossier, comme « GPT-5.5 », n'est pas un chiffre à prouver) ; le texte reste.
- **Jamais écrits par le modèle** : « Débat en cours » (les deux sources) et « Ce qui est obsolète » sont construits par le code, à partir de la base.
- **À la lecture** : les statuts sont relus. Un passage dont une preuve n'est plus sûre est masqué, et une mise à jour est proposée (jamais automatique).
- **Réglage** : Sonnet 5.6 medium (préréglage Équilibré), choisi après une mesure de 8 cours × 3 réglages le 24 déc. 2026 : les 9 seuils fixés d'avance sont tenus, high n'est pas nécessaire et prend environ 60 % de temps en plus.
- **Hors périmètre** : Vérificateur pédagogique (PR suivante : second prompt, à mesurer avec et sans, sur des erreurs plantées), diagnostic, quiz, vidéo. Limite connue : une paraphrase sans preuve d'un point contesté n'est pas détectée par le code, seulement marquée « Sans source ».
- **Tests** : dossier, contrôle des preuves, file (succès, refus, limite, panne, doublon), statut changé après coup, écran.
