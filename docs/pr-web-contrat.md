# Appels Claude avec accès au web (contrat 1.4.0)

- **But** : permettre au Vérificateur web (PR suivante) de chercher une source officielle. Aucun changement visible.
- **Contrat** : `LlmRequest.web?` et `llm_call.webDomains?` (ajouts facultatifs, aucune migration).
- **Rust** : avec `webDomains`, les seuls outils WebSearch et WebFetch, lecture limitée à ces hôtes, `--permission-mode dontAsk`, aucun fichier de réglages chargé
  (`--setting-sources ""`). Les quelques sites de documentation préapprouvés par Claude Code restent lisibles.
  Sans lui, l'appel reste sans aucun outil.
- **Trace** : le modèle noté est celui qui a le plus écrit (la lecture d'une page en sollicite un second).
- **Tests** : arguments du CLI, hôtes refusés, passage par le fournisseur.
