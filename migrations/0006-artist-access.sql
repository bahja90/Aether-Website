-- Artist page (Aether 0.64, approved by the owner on 5 December 2026; plan in the app repository,
-- Docs/plans/artist-dashboard.md). Artists sign in with a one-time emailed link; tokens are
-- stored only as SHA-256 hashes. download_counts counts every finished download anonymously:
-- the wallpaper's ID and the day, nothing about the Mac or the person.
CREATE TABLE IF NOT EXISTS artist_links (
  token_hash TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL,
  used_at    TEXT
);
CREATE INDEX IF NOT EXISTS artist_links_email ON artist_links(email,created_at);
CREATE TABLE IF NOT EXISTS artist_sessions (
  token_hash TEXT PRIMARY KEY,
  email      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS download_counts (
  wallpaper_id TEXT NOT NULL,
  day          TEXT NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (wallpaper_id, day)
);
