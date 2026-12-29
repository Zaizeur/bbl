# PR : bugs trouvés en essayant BBL sur un vrai Windows

- **But** : corriger ce qu'un essai complet de la version 0.1.275 (vrai Windows 11, vrai Claude Code) a fait apparaître.
- **Lien vers un PDF sans « .pdf »** (`arxiv.org/pdf/…`) : le binaire était importé comme un article « Sans titre » et envoyé à Claude. BBL dit maintenant de télécharger le PDF puis de le glisser ; un autre fichier binaire est refusé aussi.
- **Fichier de projet enregistré par Excel ou PowerShell** sur un Windows français (Windows-1252) : refusé avec « Encodage non reconnu ». Il est lu ; un binaire, un « CSV (MS-DOS) » ou un fichier aux deux encodages reste refusé.
- **Annonce d'un import** : elle restait sur tous les écrans, par-dessus le lecteur vidéo. Elle s'efface après 10 secondes. Un échec reste affiché, même fenêtre fermée.
- **Relecteur** `reviewer@1` → `reviewer@2` : il jugeait « un seul changement par rapport à la consigne de départ » sans la voir, et retirait des points pour un CSV à point-virgules que BBL accepte. Il reçoit les fichiers fournis que le projet cite (20 000 caractères au plus), et la forme des fichiers ne compte plus.
- **Accueil** : « Claude Code 2.1.319 (Claude Code) connecté » ne répète plus le nom.
- **Fichiers** : `import-source.ts`, `practice.rs`, `Capture.tsx`, `review.ts`, `prompt.ts`, `claude-code-provider.ts`.
- **Contrat touché** : aucun, pas de migration.
- **Tests** : un par correction.

## Mesure du Relecteur (29 déc., Sonnet medium, un projet, 2 essais par cas et par version)

| Travail relu | `reviewer@1` | `reviewer@2` |
|---|---|---|
| Bon, CSV à virgules | 4,60 et 4,40, validé | 4,80 et 4,40, validé |
| Bon, CSV à point-virgules | 4,40 et 4,20, séparateur critiqué 2 fois sur 2 | 4,40 et 4,40, séparateur jamais critiqué |
| Consigne d'après truquée (étapes et exemple ajoutés en plus) | 4,40 et 4,40, **validé à tort** | 3,80 et 4,00, refusé (critère à 2) |
| Faible | 2,00 et 2,00, refusé | 2,20 et 2,40, refusé |

Petit échantillon : il montre que les deux défauts disparaissent, pas une précision générale.
