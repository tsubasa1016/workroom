BEGIN;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA pilot;
GRANT USAGE ON SCHEMA pilot TO pilot_app;
ALTER ROLE pilot_app IN DATABASE pilot SET search_path TO pilot;

CREATE TABLE pilot.identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issuer text NOT NULL,
  subject text NOT NULL,
  given_name varchar(120),
  full_name varchar(120),
  preferred_username varchar(120),
  UNIQUE (issuer, subject)
);
CREATE TABLE pilot.sessions (
  digest text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES pilot.identities(id),
  expires_at timestamptz NOT NULL
);
CREATE TABLE pilot.login_attempts (
  digest text PRIMARY KEY,
  state text NOT NULL,
  nonce text NOT NULL,
  verifier text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE pilot.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES pilot.identities(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120)
);
CREATE TABLE pilot.memberships (
  project_id uuid REFERENCES pilot.projects(id),
  user_id uuid REFERENCES pilot.identities(id),
  PRIMARY KEY (project_id, user_id)
);
CREATE TABLE pilot.issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES pilot.projects(id),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done'))
);
CREATE INDEX ON pilot.issues (project_id);
CREATE TABLE pilot.filters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES pilot.projects(id),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  status text NOT NULL CHECK (status IN ('open', 'done'))
);
CREATE INDEX ON pilot.filters (project_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON pilot.identities, pilot.sessions,
  pilot.login_attempts, pilot.projects, pilot.memberships, pilot.issues, pilot.filters TO pilot_app;
COMMIT;
