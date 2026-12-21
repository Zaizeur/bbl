# PR9b — Import des PDF (WS3)

- **But** : un PDF glissé sur la fenêtre devient un `knowledge_item` en attente, comme un article.
- **Fichiers** : `packages/import/src/pdf.ts` (`pdfExtractor(getDocument)`, `pdfDate`), entrée `{ kind: "pdf", fileName, data }` dans `importSource`, dépendance `pdfjs-dist`.
- **Contrat touché** : aucun.
- **Choix** : pdf.js en local, injecté (build navigateur + worker dans l'app, build legacy en test) ; 200 pages au plus ; titre, auteur et date tirés des métadonnées, sinon nom du fichier ; un PDF sans texte (scanné) renvoie un message qui propose de coller le texte. Les doublons passent par le même SimHash.
- **Tests** : PDF généré dans le test (métadonnées, sans métadonnées, sans texte, fichier corrompu), conversion des dates PDF.
- **Suite** : brancher `importSource` dans la webview (glisser-déposer, Ctrl+K) avec l'écran Inbox (PR15) ; PR10 Extracteur.
