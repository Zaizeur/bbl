# PR3 — Faux fournisseur et base de démo (WS0)

- **But** : permettre à tous les workstreams de travailler sans quota ni réseau.
- **Fichiers** : nouveau paquet `packages/demo` (`fake-provider.ts`, `demo-data.ts`, `seed.ts`).
- **Contrat touché** : aucun (consomme `Provider`, `computeDiode`, migration 001).
- **FakeProvider** : rejoue des réponses enregistrées par (agent, version du prompt, entrée), valide la sortie avec le schéma Zod de la requête, peut simuler la limite d'abonnement (`rateLimitAfter`) et l'annulation.
- **Base de démo** : 30 compétences sur les 8 typologies, 23 arêtes, affirmations et maîtrise réglées pour couvrir les 6 couleurs de diode. `seedDemo` prend un simple `run(sql, params)` : node:sqlite en test, tauri-plugin-sql dans l'app.
- **Tests** : diode recalculée depuis la base = diode attendue pour les 30 compétences ; arêtes sans orphelin ; rejeu, schéma invalide, limite simulée.
- **Suite** : phase B en deux couloirs (PR4 provider Claude Code CLI · PR9 import).
