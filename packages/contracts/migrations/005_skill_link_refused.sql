-- Migration 005 : paires de compétences que l'utilisateur ne veut pas voir reliées (lien retiré à la main ou proposition ignorée).
-- La paire n'a pas de sens : a_id est toujours le plus petit identifiant, d'où une seule ligne par paire.
-- Une compétence supprimée emporte ses refus.
CREATE TABLE skill_link_refused (
  a_id TEXT NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
  b_id TEXT NOT NULL REFERENCES skill(id) ON DELETE CASCADE,
  refused_at TEXT NOT NULL,
  PRIMARY KEY (a_id, b_id),
  CHECK (a_id < b_id)
);
CREATE INDEX skill_link_refused_b ON skill_link_refused(b_id);
