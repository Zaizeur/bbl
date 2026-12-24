# Retirer ou fusionner une compétence

But : nettoyer l'arbre rempli par les imports, sans perdre ni source ni affirmation.

- `tree/skill-edit.ts` : `retireSkill`, `mergeSkill` (recopie d'abord, efface ensuite).
- `tree/SkillActions.tsx` : deux actions avec confirmation dans le détail d'une compétence.
- Contrats, prompts, schéma SQL, Rust : inchangés.
- Limite : sans alias dans le schéma, l'Extracteur peut recréer plus tard une compétence retirée ou fusionnée.
- Tests : `tree/tree.test.tsx`.
