-- Migration 003 : mini-projets guidés. Le format JSON de project, checks, review et metrics vit dans l'app (practice/).
CREATE TABLE practice_project (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES skill(id),
  -- Banc d'essai partagé entre compétences, NULL si le projet n'en utilise pas.
  testbed TEXT,
  project TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  model TEXT NOT NULL,
  -- 1 : reçu d'une compétence fusionnée, ne valide plus la compétence.
  stale INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX practice_project_skill ON practice_project(skill_id, created_at);

-- Une ligne par relecture : les vérifications en code avaient toutes réussi.
CREATE TABLE practice_run (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES practice_project(id),
  review TEXT NOT NULL,
  score REAL NOT NULL,
  -- Mesures du banc d'essai, NULL sans banc.
  metrics TEXT,
  passed INTEGER NOT NULL,
  prompt_version TEXT NOT NULL,
  model TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX practice_run_project ON practice_run(project_id, at);
