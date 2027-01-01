-- What each parent answered before anything is written, and each change of mind. The latest row stands. `said`: which wording they read.
CREATE TABLE consents (
  id TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  at INTEGER NOT NULL,
  yes INTEGER NOT NULL,
  said INTEGER NOT NULL
);
-- The journal as it was before the first change of a day. The bytes are in `files`, under `copie/<day>`.
CREATE TABLE copies (day TEXT PRIMARY KEY, at INTEGER NOT NULL);

-- Deleted now means emptied: only the name of the row stays, so that a phone that was offline does not bring it back. The same for all that was deleted before.
UPDATE ops SET message = NULL WHERE message IS NOT NULL AND (id IN (SELECT id FROM entries WHERE deleted_at IS NOT NULL) OR target IN (SELECT id FROM entries WHERE deleted_at IS NOT NULL));
UPDATE entries SET start_at = 0, end_at = NULL, data = '{}', author = '', stamps = '{}' WHERE deleted_at IS NOT NULL;
DELETE FROM plan_log WHERE plan_id IN (SELECT id FROM plans WHERE deleted_at IS NOT NULL);
DELETE FROM cues WHERE plan_id IN (SELECT id FROM plans WHERE deleted_at IS NOT NULL);
UPDATE replies SET deleted_at = (SELECT deleted_at FROM plans WHERE plans.id = plan_id) WHERE deleted_at IS NULL AND plan_id IN (SELECT id FROM plans WHERE deleted_at IS NOT NULL);
UPDATE replies SET text = '', author = '' WHERE deleted_at IS NOT NULL;
UPDATE plans SET from_date = '', text = '', author = '', done_by = NULL, until_date = NULL, about = NULL WHERE deleted_at IS NOT NULL;
DELETE FROM files WHERE key IN (SELECT id FROM docs WHERE deleted_at IS NOT NULL UNION ALL SELECT id FROM voices WHERE deleted_at IS NOT NULL);
UPDATE docs SET name = '', author = '' WHERE deleted_at IS NOT NULL;
UPDATE voices SET text = NULL, engine = NULL, author = '' WHERE deleted_at IS NOT NULL;
