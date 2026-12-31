-- What this family is called, and the key that signs its notifications.
CREATE TABLE about (k TEXT PRIMARY KEY, v TEXT NOT NULL);

-- Documents and recordings, cut in pieces: a row holds 2 MB at most.
CREATE TABLE files (key TEXT NOT NULL, n INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (key, n)) WITHOUT ROWID;

-- Which of the consultant's devices opened this session, so that closing the device closes it here too.
ALTER TABLE access ADD COLUMN device TEXT;
