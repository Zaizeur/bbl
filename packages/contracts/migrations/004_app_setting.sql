-- Migration 004 : réglages de l'app, jusqu'ici gardés dans le localStorage de la webview.
-- value : texte tel que l'app l'écrit (JSON le plus souvent) ; son format vit dans l'app.
CREATE TABLE app_setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
