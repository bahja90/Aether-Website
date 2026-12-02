-- Third-party author submissions (ADR 0001 in this repository: docs/ADR-0001-author-submissions.md).
-- Files live in the private R2 bucket bound as SUBMISSIONS until approved and published.
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'uploading'
    CHECK(status IN ('uploading','pending','approved','published','refused','withdrawn')),
  author_name TEXT NOT NULL,
  author_email TEXT NOT NULL,
  author_url TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  description TEXT NOT NULL DEFAULT '',
  ai_tools TEXT NOT NULL DEFAULT 'no' CHECK(ai_tools IN ('no','yes')),
  kind TEXT NOT NULL CHECK(kind IN ('Static','Animated')),
  extension TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_count INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  pixel_width INTEGER NOT NULL,
  pixel_height INTEGER NOT NULL,
  palette TEXT NOT NULL,
  upload_token_hash TEXT NOT NULL,
  file_received INTEGER NOT NULL DEFAULT 0,
  thumbnail_received INTEGER NOT NULL DEFAULT 0,
  rights_confirmed_at TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  refusal_reason TEXT NOT NULL DEFAULT '',
  wallpaper_id TEXT NOT NULL DEFAULT '',
  public_url TEXT NOT NULL DEFAULT '',
  received_email TEXT NOT NULL DEFAULT '',
  decision_email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  submitted_at TEXT NOT NULL DEFAULT '',
  decided_at TEXT NOT NULL DEFAULT '',
  published_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS submission_status ON submissions(status,created_at);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
INSERT OR IGNORE INTO settings(key,value) VALUES('publishing','off');
