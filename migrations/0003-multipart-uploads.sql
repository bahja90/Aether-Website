-- Large files upload in 50 MB parts (Pages Functions accept at most 100 MB per request on the free plan).
ALTER TABLE submissions ADD COLUMN upload_id TEXT NOT NULL DEFAULT '';
ALTER TABLE submissions ADD COLUMN parts TEXT NOT NULL DEFAULT '[]';
