PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS clients (id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS ratings (wallpaper_id TEXT NOT NULL, client_id TEXT NOT NULL REFERENCES clients(id), stars INTEGER NOT NULL CHECK(stars BETWEEN 1 AND 5), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(wallpaper_id,client_id));
CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, wallpaper_id TEXT NOT NULL, client_id TEXT NOT NULL REFERENCES clients(id), reason TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewing','resolved','dismissed')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS events (client_id TEXT NOT NULL REFERENCES clients(id), type TEXT NOT NULL CHECK(type IN ('download','active')), wallpaper_id TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, PRIMARY KEY(client_id,type,wallpaper_id,day));
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS report_status ON reports(status,created_at);
CREATE INDEX IF NOT EXISTS event_day ON events(day,type);
