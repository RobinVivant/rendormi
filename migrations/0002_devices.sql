-- Phones whose parent asked to be told about a new plan. Each goes with the link it was opened with.
CREATE TABLE devices (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
