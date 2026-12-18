-- Migration 001 : schéma initial de BBL. L'unité de vérité est l'affirmation (claim).
PRAGMA foreign_keys = ON;

CREATE TABLE source (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('manual','credible_catalog','rss')),
  url TEXT,
  domain TEXT,
  product TEXT,
  trust_level TEXT NOT NULL CHECK (trust_level IN ('A','B','C')),
  user_trusted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE knowledge_item (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES source(id),
  canonical_url TEXT,
  title TEXT NOT NULL,
  author TEXT,
  published_at TEXT,
  imported_at TEXT NOT NULL,
  text TEXT NOT NULL,
  summary TEXT,
  typology TEXT,
  simhash TEXT,
  score REAL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','classified','duplicate','error'))
);
CREATE UNIQUE INDEX knowledge_item_url ON knowledge_item(canonical_url) WHERE canonical_url IS NOT NULL;
CREATE VIRTUAL TABLE knowledge_item_fts USING fts5(title, text, summary, content='knowledge_item', content_rowid='rowid');

CREATE TABLE claim (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES knowledge_item(id),
  text TEXT NOT NULL,
  quote TEXT NOT NULL,
  sort TEXT NOT NULL CHECK (sort IN ('fact','practice')),
  product TEXT,
  status TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current','contested','obsolete','rejected','to_test')),
  superseded_by TEXT REFERENCES claim(id)
);

CREATE TABLE claim_relation (
  from_id TEXT NOT NULL REFERENCES claim(id),
  to_id TEXT NOT NULL REFERENCES claim(id),
  type TEXT NOT NULL CHECK (type IN ('replaces','refines','contradicts')),
  evidence TEXT,
  PRIMARY KEY (from_id, to_id, type)
);

CREATE TABLE claim_event (
  id TEXT PRIMARY KEY,
  claim_id TEXT NOT NULL REFERENCES claim(id),
  old_status TEXT,
  new_status TEXT NOT NULL,
  cause TEXT NOT NULL CHECK (cause IN ('source','verification','arbitration')),
  at TEXT NOT NULL,
  undoable INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE skill (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  typology TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('beginner','intermediate','advanced')),
  summary TEXT
);

CREATE TABLE skill_claim (
  skill_id TEXT NOT NULL REFERENCES skill(id),
  claim_id TEXT NOT NULL REFERENCES claim(id),
  weight REAL NOT NULL DEFAULT 1,
  PRIMARY KEY (skill_id, claim_id)
);

CREATE TABLE skill_edge (
  from_id TEXT NOT NULL REFERENCES skill(id),
  to_id TEXT NOT NULL REFERENCES skill(id),
  type TEXT NOT NULL CHECK (type IN ('prerequisite','neighbor','replaces','variant_of')),
  PRIMARY KEY (from_id, to_id, type)
);

CREATE TABLE mastery (
  skill_id TEXT PRIMARY KEY REFERENCES skill(id),
  diagnostic TEXT,
  started_at TEXT,
  quiz_passed_at TEXT,
  project_validated_at TEXT
);

CREATE TABLE review_card (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES skill(id),
  question TEXT NOT NULL,
  stability REAL NOT NULL,
  difficulty REAL NOT NULL,
  due_at TEXT NOT NULL,
  lapses INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE lesson (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES skill(id),
  version INTEGER NOT NULL,
  course TEXT,
  video_scenes TEXT,
  quiz TEXT,
  claim_ids TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  model TEXT NOT NULL,
  stale INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE quiz_attempt (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lesson(id),
  answers TEXT NOT NULL,
  reasoning TEXT,
  score REAL NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE user_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  typologies TEXT NOT NULL DEFAULT '[]',
  level TEXT NOT NULL DEFAULT 'beginner',
  tools TEXT NOT NULL DEFAULT '[]',
  goal TEXT,
  language TEXT NOT NULL DEFAULT 'fr'
);

-- Traces réelles : une ligne par appel LLM (section « Partir des traces réelles »).
CREATE TABLE llm_call (
  id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('ok','cli_error','invalid_schema','rejected','rate_limited')),
  attempts INTEGER NOT NULL DEFAULT 1,
  cache_key TEXT,
  at TEXT NOT NULL
);
CREATE INDEX llm_call_agent ON llm_call(agent, at);

-- File persistante (pause/reprise à la limite Pro).
CREATE TABLE task_queue (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  priority INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','paused','done','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  not_before TEXT,
  created_at TEXT NOT NULL
);
