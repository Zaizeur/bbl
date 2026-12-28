-- Migration 006 : avancement de la lecture d'une source trop longue pour un seul appel à Claude, partie par partie.
-- Une ligne par partie déjà traitée ; [start_at, end_at[ est en caractères dans knowledge_item.text.
-- Ce qui n'a pas de ligne n'a pas été lu. Un contenu lu en un seul appel n'en a aucune.
CREATE TABLE item_part (
  item_id TEXT NOT NULL REFERENCES knowledge_item(id) ON DELETE CASCADE,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  -- read : lue ; failed : réponse inexploitable, à compter comme non lue.
  state TEXT NOT NULL CHECK (state IN ('read','failed')),
  -- Réponse de l'Extracteur (JSON), gardée pour reprendre sans repayer ; NULL si la partie était déjà connue.
  output TEXT,
  PRIMARY KEY (item_id, start_at),
  CHECK (start_at >= 0 AND end_at > start_at)
);
