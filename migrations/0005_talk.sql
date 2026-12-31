-- What people answer to a plan.
CREATE TABLE replies (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  deleted_at INTEGER
);
-- Spoken notes. The bytes are in the FILES store, under the same id.
CREATE TABLE voices (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('audio/mp4', 'audio/webm')),
  seconds INTEGER NOT NULL,
  size INTEGER NOT NULL,
  author TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  -- What it is about: an entry, a plan or an answer. NULL when it stands on its own.
  about TEXT,
  -- Its words, and which engine wrote them. NULL once corrected by hand.
  text TEXT,
  engine TEXT CHECK (engine IN ('nano', 'fr')),
  text_at INTEGER NOT NULL DEFAULT 0,
  deleted_at INTEGER
);
CREATE INDEX voices_about ON voices (about);
