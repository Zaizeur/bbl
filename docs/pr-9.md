# PR9 — Import, extraction, doublons (WS3)

- **But** : un lien d'article ou un texte collé devient un `knowledge_item` en statut `pending`, prêt pour l'Extracteur (PR10), sans consommer de quota.
- **Fichiers** : nouveau paquet `packages/import` : `url.ts` (URL canonique, format), `extract.ts` (Readability en local), `simhash.ts`, `repo.ts` (`ImportRepo` + implémentation SQL sur la migration 001), `import-source.ts` (`importSource(input, deps)`).
- **Contrat touché** : aucun. Consomme `KnowledgeItem`, `Source`, la migration 001 et la forme de `http_fetch`.
- **Déroulé** : URL canonique (https, sans www, fragment ni paramètres de suivi) → déjà importée ? → format → `http_fetch` → URL finale après redirection → Readability → SimHash 64 bits sur triplets de mots → quasi-doublon si ≤ 3 bits d'écart (enregistré en `duplicate`, avec `duplicateOf`) → source manuelle par domaine, niveau C → insertion + index FTS.
- **Choix** : `fetch` et `parseHtml` injectés (Tauri + DOMParser dans l'app, jsdom en test) ; YouTube, X, GitHub et PDF répondent `unsupported` avec un repli « colle le texte » en français.
- **Tests** : URL canonique et formats, SimHash (stable, retouche proche, autre texte loin), import d'article (texte sans menu, auteur, date, FTS), réimport sans réseau, redirection, quasi-doublon URL et texte collé, texte trop court, 404, hors ligne.
- **Suite** : PR9b PDF (pdf.js, glisser-déposer) et branchement `importSource` dans la webview ; PR10 Extracteur ; PR20 catalogue (niveaux A/B) ; PR21 YouTube, X, GitHub.
