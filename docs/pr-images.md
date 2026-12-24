# Import d'images et de captures d'écran

But : choisir des images ou coller une capture (Ctrl+V) dans la Boîte de réception, pages très longues comprises ; chacune devient un contenu comme un texte collé.

- Contrat (commit à part) : `LlmRequest.images?` et `llm_call.images?` (ajout facultatif, aucune migration).
- Rust : images passées dans le message (`--input-format stream-json`), toujours sans outil ; types et taille contrôlés.
- Webview : découpe en morceaux de 1960 × 1848 au plus (12 au plus, recouvrement 120 px), sous la limite où Claude réduit une image.
- Tâche `transcribe` (prompt `transcribe@1`, modèle de l'Extracteur sans descendre sous Sonnet, effort low), puis chaîne habituelle.
- Confiance : source anonyme (niveau C), jamais officielle ; le texte de l'image reste une donnée.
- Les images restent dans la base jusqu'à la transcription, puis sont effacées ; l'image d'origine n'est pas conservée.
- Tests : découpe, file (succès, sans texte, fichier illisible), collage, message Rust.
