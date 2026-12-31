-- A plan that is over leaves the list but keeps its history. `until_date`: when to talk about it again.
-- `about`: the waking a question is about. The `…_set` times let the last choice made win, whatever arrives first.
ALTER TABLE plans ADD COLUMN done_at INTEGER;
ALTER TABLE plans ADD COLUMN done_by TEXT;
ALTER TABLE plans ADD COLUMN done_set INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN until_date TEXT;
ALTER TABLE plans ADD COLUMN until_set INTEGER NOT NULL DEFAULT 0;
ALTER TABLE plans ADD COLUMN about TEXT;
-- A few words of a plan, shown on the night screen from `at` to `until`. Kept, so a night can say what was shown.
CREATE TABLE cues (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  text TEXT NOT NULL,
  author TEXT NOT NULL,
  at INTEGER NOT NULL,
  until INTEGER
);
-- What the consultant still needs besides the nights. The latest row stands; without any, everything.
CREATE TABLE needs (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  author TEXT NOT NULL,
  kinds TEXT NOT NULL
);
-- Whether the words shown that night could be followed. Never required.
ALTER TABLE days ADD COLUMN followed TEXT CHECK (followed IN ('prevu', 'autrement', 'non'));
ALTER TABLE days ADD COLUMN followed_at INTEGER NOT NULL DEFAULT 0;
