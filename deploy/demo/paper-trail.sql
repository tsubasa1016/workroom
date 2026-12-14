\set ON_ERROR_STOP on
\connect pilot postgres
BEGIN;
SET LOCAL search_path TO pilot, pg_catalog;

INSERT INTO identities (id, issuer, subject, given_name, full_name, preferred_username)
VALUES
  ('651f0000-0000-4000-8000-000000000001', 'http://127.0.0.1:8187/realms/pilot',
   'e2120000-0000-4000-8000-000000000001', 'Rowan', 'Rowan Folio', 'paper-owner'),
  ('651f0000-0000-4000-8000-000000000002', 'http://127.0.0.1:8187/realms/pilot',
   'e2120000-0000-4000-8000-000000000002', 'Quinn', 'Quinn Ream', 'paper-editor'),
  ('651f0000-0000-4000-8000-000000000003', 'http://127.0.0.1:8187/realms/pilot',
   'e2120000-0000-4000-8000-000000000003', 'Avery', 'Avery Quill', 'paper-viewer');

INSERT INTO projects (id, owner_id, name, brief, owner_display_label)
VALUES ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000001',
  'Paper Trail Launch', 'Launch a fictional stationery subscription, from cover proofs to the first dispatch.',
  'Rowan Folio');

INSERT INTO memberships (project_id, user_id, role, display_label)
VALUES
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000002', 'editor', 'Quinn Ream'),
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000003', 'viewer', 'Avery Quill');

INSERT INTO epics (project_id, id, name)
VALUES
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000021', 'Design the collection'),
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000022', 'Prepare dispatch');

INSERT INTO milestones (project_id, id, name, due_date)
VALUES
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000031', 'Print approval', '2027-02-12'),
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000032', 'First dispatch', '2027-02-26');

INSERT INTO issues (project_id, id, title, status, rank, epic_id, assignee_id, start_date, finish_date)
VALUES
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000041',
   'Choose paper stock', 'done', 1, '651f0000-0000-4000-8000-000000000021',
   '651f0000-0000-4000-8000-000000000001', '2027-02-01', '2027-02-04'),
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000042',
   'Review cover proofs', 'in-progress', 2, '651f0000-0000-4000-8000-000000000021',
   '651f0000-0000-4000-8000-000000000002', '2027-02-05', '2027-02-12'),
  ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000043',
   'Pack the first subscription boxes', 'open', 3, '651f0000-0000-4000-8000-000000000022',
   '651f0000-0000-4000-8000-000000000002', '2027-02-15', '2027-02-26');

INSERT INTO dependencies (project_id, predecessor_id, successor_id)
VALUES ('651f0000-0000-4000-8000-000000000010', '651f0000-0000-4000-8000-000000000042',
  '651f0000-0000-4000-8000-000000000043');
COMMIT;
