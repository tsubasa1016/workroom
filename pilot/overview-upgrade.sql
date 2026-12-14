-- For an existing database that already has the Workroom schema.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO pilot, pg_catalog;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS brief text CHECK (char_length(brief) BETWEEN 1 AND 2000),
  ADD COLUMN IF NOT EXISTS owner_display_label text CHECK (char_length(owner_display_label) BETWEEN 1 AND 120);
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS display_label text CHECK (char_length(display_label) BETWEEN 1 AND 120);
COMMIT;
