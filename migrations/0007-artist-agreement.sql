-- Artist Agreement (11 December 2026, owner's request). Additive only.
-- Which version of dist/artist-agreement.html the artist accepted with the submission.
-- Earlier submissions keep '' (they accepted the older contribution terms checkbox).
ALTER TABLE submissions ADD COLUMN agreement_version TEXT NOT NULL DEFAULT '';
