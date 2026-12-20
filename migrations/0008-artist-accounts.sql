-- Artist accounts (20 December 2026, Mohamed's direction): "Submit your art" leads to sign up / log in,
-- and artists submit, follow their work and edit their profile from their own portal.
-- Sign-in stays passwordless: a 6-digit code (and a one-time link) sent by email. Codes are stored
-- only as SHA-256 hashes. Apply before deploying the code that needs it.
CREATE TABLE IF NOT EXISTS artists (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL DEFAULT '',
  bio            TEXT NOT NULL DEFAULT '',
  website        TEXT NOT NULL DEFAULT '',
  links          TEXT NOT NULL DEFAULT '[]',
  avatar         TEXT NOT NULL DEFAULT '',
  public_profile INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','blocked')),
  verified       INTEGER NOT NULL DEFAULT 0,
  notify_stats   INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS artist_codes (
  email      TEXT NOT NULL,
  purpose    TEXT NOT NULL DEFAULT 'sign-in' CHECK(purpose IN ('sign-in','change-email')),
  code_hash  TEXT NOT NULL,
  artist_id  TEXT NOT NULL DEFAULT '',
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (email, purpose)
);
ALTER TABLE submissions ADD COLUMN artist_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS submissions_artist ON submissions(artist_id);

-- Everyone who already sent art gets an account under the email they used, named as they last signed.
INSERT OR IGNORE INTO artists(id,email,name)
  SELECT lower(hex(randomblob(16))), lower(author_email), author_name FROM submissions s
  WHERE status!='uploading' AND created_at=(SELECT MAX(created_at) FROM submissions t WHERE lower(t.author_email)=lower(s.author_email) AND t.status!='uploading')
  GROUP BY lower(author_email);
UPDATE submissions SET artist_id=(SELECT id FROM artists WHERE artists.email=lower(submissions.author_email)) WHERE artist_id='';
