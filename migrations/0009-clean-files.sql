-- Clean wallpapers only for supporters. Apply before the code that uses it is deployed.
-- A pass lets one purchase download clean files for an hour. Only hashes are kept: of the pass, and of
-- Apple's purchase number together with the server's secret salt.
CREATE TABLE clean_passes(token_hash TEXT PRIMARY KEY,purchase TEXT NOT NULL,sandbox INTEGER NOT NULL DEFAULT 0,expires INTEGER NOT NULL);
CREATE INDEX clean_passes_purchase ON clean_passes(purchase);
CREATE INDEX clean_passes_expires ON clean_passes(expires);
-- What Apple told us about refunds. signed_at (milliseconds) keeps an older message from undoing a newer one.
CREATE TABLE refunds(purchase TEXT PRIMARY KEY,refunded INTEGER NOT NULL,signed_at INTEGER NOT NULL);
-- Copies with the watermark inside the picture. target is 'submission/<id>' (work under review) or
-- 'catalog/<id>' (a wallpaper that was published before clean files became private).
CREATE TABLE marked_files(target TEXT PRIMARY KEY,extension TEXT NOT NULL,byte_count INTEGER NOT NULL,sha256 TEXT NOT NULL,
  original_sha256 TEXT NOT NULL,original_public_key TEXT NOT NULL DEFAULT '',public_key TEXT NOT NULL DEFAULT '',
  prepared_at TEXT,original_removed_at TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
