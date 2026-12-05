-- Focus point on upload (Aether 0.64.3). Approved plan: Aether repository
-- Docs/plans/focus-point-on-upload.md (owner's approval, 5 December 2026). Additive only.
-- Where the artwork's subject sits, 0…1 from the left and from the top. NULL = not marked, so
-- wide and tall displays keep the centre. The server refuses values outside 0…1.
ALTER TABLE submissions ADD COLUMN focus_x REAL;
ALTER TABLE submissions ADD COLUMN focus_y REAL;
