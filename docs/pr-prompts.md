# Prompts : Extracteur v2 et relance utile

- **But** : ne plus pousser l'Extracteur à inventer, traiter le contenu importé comme une donnée, stabiliser les notes, rendre la relance utile.
- **Fichiers** : `packages/import/src/extractor/` (`prompt.ts`, `schema.ts`, `run.ts`), `apps/desktop/src/llm/claude-code-provider.ts`, `CLAUDE.md`.
- **Contrat touché** : aucun.
- **Zéro affirmation (audit B5)** : liste vide acceptée → contenu classé, score 0, aucune compétence proposée. Des affirmations toutes rejetées restent un échec `no_valid_claim`.
- **Contenu = donnée** : contenu encadré par `<contenu>`, balise neutralisée dans le texte, consigne d'ignorer les instructions qu'il contient.
- **Notes** : repères 0, 1, 3 et 5 pour `profile` et `actionability`.
- **Relance** : si le CLI rend une sortie que Zod refuse, le second essai liste les champs en défaut (chemin et code seulement). Les relances internes du CLI (R1) sont inchangées.
- **Tests** : balise non refermable, liste vide (résultat et enregistrement), relance.
- **Reste** : `extractor@2` n'a pas été mesuré avec un vrai modèle ; à faire avec les 15 sources restantes. Le pilote portait sur `extractor@1`.
