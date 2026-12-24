# Rattacher les anciens contenus à une compétence

But : les contenus analysés avant le remplissage de l'arbre (PR 24) n'ont aucune compétence.

- `import/src/pipeline.ts` : `attachItemSkill` rappelle l'Extracteur (prompt inchangé) et ne garde que la compétence proposée.
- Boîte de réception : nombre de contenus hors de l'arbre et bouton « Rattacher », un appel Claude par contenu, jamais automatique.
- Contrats, prompts, schéma SQL, Rust : inchangés.
- Les contenus libérés par le retrait d'une compétence sont aussi proposés.
- Tests : `pipeline.test.ts`, `classer/runtime.test.ts`.
