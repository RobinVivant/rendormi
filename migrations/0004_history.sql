-- Every version of a plan, the first one included.
CREATE TABLE plan_log (
  plan_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  author TEXT NOT NULL,
  from_date TEXT NOT NULL,
  text TEXT NOT NULL
);
INSERT INTO plan_log SELECT id, updated_at, author, from_date, text FROM plans;
-- What this phone does not want to hear about. Empty: it rings for everything.
ALTER TABLE devices ADD COLUMN mutes TEXT NOT NULL DEFAULT '';
