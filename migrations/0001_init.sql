-- One row per personal link. Only the SHA-256 of the secret is stored.
CREATE TABLE access (
  token_hash TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('parent', 'coach', 'tap')),
  created_at INTEGER NOT NULL
);

CREATE TABLE entries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('sleep', 'wake', 'food', 'note')),
  start_at INTEGER NOT NULL,
  end_at INTEGER,
  data TEXT NOT NULL CHECK (json_valid(data)),
  author TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  -- When each field was last set, so two people editing different fields both win.
  stamps TEXT NOT NULL CHECK (json_valid(stamps)),
  -- A write based on an outdated read sets this to NULL, which cancels the whole batch.
  rev INTEGER NOT NULL DEFAULT 1,
  CHECK (end_at IS NULL OR end_at >= start_at)
);
CREATE INDEX entries_start ON entries (start_at);

-- Presses take turns: each one is worked out from all the previous ones.
CREATE TABLE turn (id INTEGER PRIMARY KEY CHECK (id = 1), n INTEGER NOT NULL);
INSERT INTO turn VALUES (1, 0);

-- What the parents confirmed about a day. No row means nobody confirmed anything.
CREATE TABLE days (
  date TEXT PRIMARY KEY,
  night TEXT CHECK (night IN ('complete', 'partial')),
  night_at INTEGER NOT NULL DEFAULT 0,
  naps TEXT CHECK (naps IN ('complete', 'partial')),
  naps_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  from_date TEXT NOT NULL,
  text TEXT NOT NULL,
  author TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

-- Applied operations, so a phone that resends its queue changes nothing.
CREATE TABLE ops (
  id TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL,
  message TEXT,
  -- The entry a press ended up in, for edits this phone made before knowing.
  target TEXT
);
