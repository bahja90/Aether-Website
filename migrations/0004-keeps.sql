-- Popular, by who keeps a wallpaper (Aether 0.64). Approved plan: Aether repository
-- Docs/plans/popular-by-keeps.md (owner's approval, 5 December 2026). Additive only.
-- One row per installation per catalog wallpaper, at most once ever; only sent by apps
-- with Share Anonymous Usage on. "Delete my participation" removes the rows.
CREATE TABLE IF NOT EXISTS keeps (
  client_id    TEXT NOT NULL REFERENCES clients(id),
  wallpaper_id TEXT NOT NULL,
  day          TEXT NOT NULL,
  PRIMARY KEY (client_id, wallpaper_id)
);
CREATE INDEX IF NOT EXISTS keeps_wallpaper ON keeps(wallpaper_id);
