-- Pictures and PDF files. The bytes are in the FILES store, under the same id.
CREATE TABLE docs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('application/pdf', 'image/jpeg')),
  size INTEGER NOT NULL,
  author TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  deleted_at INTEGER
);
