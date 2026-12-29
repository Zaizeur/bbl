# Chercher dans ses savoirs (Ctrl+K)

But : retrouver depuis n'importe quel écran une compétence, un savoir, une source ou un passage de cours, avec sa source, sa date et sa fraîcheur, puis y aller.

- Local, sans appel à Claude : index construit en mémoire à chaque ouverture ; accents, majuscules et ligatures ignorés ; tous les mots doivent être présents, le titre pèse plus.
- Ctrl+K ouvre la recherche ; « Capturer » passe à Ctrl+I (Ctrl+V et glisser-déposer inchangés).
- Compétence → écran Arbre, sélectionnée. Passage → écran Leçon, au bon endroit. Source et savoir → fiche dans la fenêtre (texte complet, extrait surligné, affirmations).
- Affirmations écartées, doublons et passages que le cours masque : jamais proposés.
- Fichiers : `apps/desktop/src/search/`, `App.tsx`, `AppShell.tsx`, `TreeView.tsx`, `LessonView.tsx`, `Capture.tsx`.
- Contrats, prompts, migrations, Rust : inchangés. La table FTS5 existante ne couvre que les contenus : non utilisée.
- Tests : normalisation, index sur une vraie base SQLite, clavier, navigation.
