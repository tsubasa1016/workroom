-- Run as the schema owner with psql after schema.sql.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path TO pilot, pg_catalog;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'editor'
  CHECK (role IN ('editor', 'viewer'));
CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships (user_id);

ALTER TABLE issues DROP CONSTRAINT IF EXISTS issues_status_check;
ALTER TABLE issues ADD CONSTRAINT issues_status_check CHECK (status IN ('open', 'in-progress', 'done'));
ALTER TABLE filters DROP CONSTRAINT IF EXISTS filters_status_check;
ALTER TABLE filters ADD CONSTRAINT filters_status_check CHECK (status IN ('open', 'in-progress', 'done'));

CREATE TABLE IF NOT EXISTS epics (
  project_id uuid REFERENCES projects(id),
  id uuid DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  PRIMARY KEY (project_id, id)
);
CREATE TABLE IF NOT EXISTS sprints (
  project_id uuid REFERENCES projects(id),
  id uuid DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  start_date date NOT NULL CHECK (start_date >= DATE '1970-01-01'),
  finish_date date NOT NULL CHECK (finish_date BETWEEN start_date AND DATE '2100-12-31'),
  PRIMARY KEY (project_id, id)
);
CREATE TABLE IF NOT EXISTS milestones (
  project_id uuid REFERENCES projects(id),
  id uuid DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  due_date date NOT NULL CHECK (due_date BETWEEN DATE '1970-01-01' AND DATE '2100-12-31'),
  PRIMARY KEY (project_id, id)
);

ALTER TABLE issues ADD COLUMN IF NOT EXISTS rank bigint CHECK (rank > 0),
  ADD COLUMN IF NOT EXISTS epic_id uuid,
  ADD COLUMN IF NOT EXISTS sprint_id uuid,
  ADD COLUMN IF NOT EXISTS assignee_id uuid REFERENCES identities(id),
  ADD COLUMN IF NOT EXISTS start_date date,
  ADD COLUMN IF NOT EXISTS finish_date date;
WITH previous_ranks AS (
  SELECT project_id, max(rank) AS last_rank FROM issues GROUP BY project_id
), missing_ranks AS (
  SELECT i.id, coalesce(p.last_rank, 0) +
    row_number() OVER (PARTITION BY i.project_id ORDER BY i.title, i.id) AS rank
  FROM issues i JOIN previous_ranks p USING (project_id) WHERE i.rank IS NULL
)
UPDATE issues i SET rank = m.rank FROM missing_ranks m WHERE i.id = m.id;
ALTER TABLE issues ALTER COLUMN rank SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'issues'::regclass AND conname = 'issues_project_rank_key') THEN
    ALTER TABLE issues ADD CONSTRAINT issues_project_rank_key UNIQUE (project_id, rank) DEFERRABLE,
      ADD CONSTRAINT issues_project_id_key UNIQUE (project_id, id),
      ADD CONSTRAINT issues_epic_fk FOREIGN KEY (project_id, epic_id) REFERENCES epics(project_id, id),
      ADD CONSTRAINT issues_sprint_fk FOREIGN KEY (project_id, sprint_id) REFERENCES sprints(project_id, id),
      ADD CONSTRAINT issues_date_range CHECK (
        (start_date IS NULL AND finish_date IS NULL) OR
        (start_date IS NOT NULL AND finish_date IS NOT NULL
          AND start_date >= DATE '1970-01-01' AND finish_date BETWEEN start_date AND DATE '2100-12-31')
      );
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS dependencies (
  project_id uuid,
  predecessor_id uuid,
  successor_id uuid,
  PRIMARY KEY (project_id, predecessor_id, successor_id),
  CHECK (predecessor_id <> successor_id),
  FOREIGN KEY (project_id, predecessor_id) REFERENCES issues(project_id, id),
  FOREIGN KEY (project_id, successor_id) REFERENCES issues(project_id, id)
);
CREATE TABLE IF NOT EXISTS comments (
  project_id uuid,
  issue_id uuid,
  id uuid DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL REFERENCES identities(id),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, issue_id, id),
  FOREIGN KEY (project_id, issue_id) REFERENCES issues(project_id, id)
);
CREATE TABLE IF NOT EXISTS subtasks (
  project_id uuid,
  issue_id uuid,
  id uuid DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  done boolean NOT NULL DEFAULT false,
  PRIMARY KEY (project_id, issue_id, id),
  FOREIGN KEY (project_id, issue_id) REFERENCES issues(project_id, id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON epics, sprints, milestones, dependencies, comments, subtasks TO pilot_app;

-- Keep the additive Overview changes in sync with overview-upgrade.sql.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS brief text CHECK (char_length(brief) BETWEEN 1 AND 2000),
  ADD COLUMN IF NOT EXISTS owner_display_label text CHECK (char_length(owner_display_label) BETWEEN 1 AND 120);
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS display_label text CHECK (char_length(display_label) BETWEEN 1 AND 120);
COMMIT;
