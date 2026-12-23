# R3b — Chaîne Classer branchée dans l'app (WS3)

- **But** : coller un lien ou un texte, ou choisir un PDF, dans la boîte de réception ; l'import puis l'analyse partent seuls.
- **Fichiers** : `apps/desktop/src/classer/` (`classer.ts` gestionnaires, `runtime.ts` assemblage, `InboxView.tsx`), `App.tsx`.
- **Contrat touché** : aucun (affiche `relevance_reason`, contrats 1.2.0). Utilise `openAppDb`, `http_fetch`, `TaskQueue`, `ClaudeCodeProvider`, `classifyItem`.
- **Choix** : import immédiat (sans LLM), analyse en file ; page injoignable remise en file ; file relancée au démarrage et toutes les minutes ; le passage s'arrête dès que la file est en pause.
- **Limites** : un contenu dont l'analyse a échoué 3 fois reste « en attente » sans bouton de relance ; `dist` et le .exe non essayés à la main.
- **Tests** : chaîne complète, texte, panne affichée, limite, lien injoignable, profil, boîte de réception dans l'app.
