-- Run against the pilot database before starting the profile-enabled app.
\set ON_ERROR_STOP on
BEGIN;
ALTER TABLE pilot.identities
  ADD COLUMN IF NOT EXISTS given_name varchar(120),
  ADD COLUMN IF NOT EXISTS full_name varchar(120),
  ADD COLUMN IF NOT EXISTS preferred_username varchar(120);
COMMIT;
