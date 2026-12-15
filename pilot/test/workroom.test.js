import assert from 'node:assert/strict';
import test from 'node:test';
import { Pool } from 'pg';
import { projectRole, requireRole } from '../store.js';
import { dateRange, rankedMove } from '../planning.js';
import { homePage, renderProject } from '../ui.js';
import { readProject, writeProject } from '../workroom.js';

test('stored membership grants only the corresponding project access', () => {
  const project = { owner_id: 'owner' };
  assert.equal(projectRole('owner', project, 'viewer'), 'owner');
  assert.equal(projectRole('editor', project, 'editor'), 'editor');
  assert.equal(projectRole('viewer', project, 'viewer'), 'viewer');
  assert.equal(projectRole('outsider', project, 'owner'), null);
  assert.throws(() => requireRole('viewer', ['owner', 'editor']), { status: 404 });
});

test('schedule validates real calendar days, bounds, and paired dates', () => {
  const range = (start, finish) => dateRange(new URLSearchParams({ start, finish }));
  assert.deepEqual(range('', ''), [null, null]);
  assert.deepEqual(range('2028-02-29', '2028-03-01'), ['2028-02-29', '2028-03-01']);
  for (const pair of [['2027-02-29', '2027-03-01'], ['2027-04-01', '2027-03-01'],
    ['', '2027-03-01'], ['1900-01-01', '2027-03-01'], ['2027-01-01', '2101-01-01']]) {
    assert.throws(() => range(...pair), { status: 400 });
  }
});

test('ranking swaps neighbors or moves to the top without disturbing other items', () => {
  assert.deepEqual(rankedMove(['a', 'b', 'c', 'd'], 'c', 'up'), ['a', 'c', 'b', 'd']);
  assert.deepEqual(rankedMove(['a', 'b', 'c', 'd'], 'b', 'down'), ['a', 'c', 'b', 'd']);
  assert.deepEqual(rankedMove(['a', 'b', 'c', 'd'], 'd', 'top'), ['d', 'a', 'b', 'c']);
  assert.deepEqual(rankedMove(['a', 'b'], 'a', 'up'), ['a', 'b']);
  assert.throws(() => rankedMove(['a'], 'b', 'top'), { status: 404 });
});

test('malformed Workroom requests roll back before querying or changing feature data', async t => {
  const project = { id: 'project', owner_id: 'owner' };
  const user = '00000000-0000-0000-0000-000000000001';
  const successor = '00000000-0000-0000-0000-000000000002';
  const queries = [];
  t.mock.method(Pool.prototype, 'connect', async () => ({
    async query(sql) {
      queries.push(sql);
      return { rows: [project] };
    },
    release() {},
  }));
  const cases = [
    ['overview', null, null, ''],
    ['overview', null, null, 'brief=&brief=duplicate'],
    ['overview', null, null, 'brief=' + 'x'.repeat(2001)],
    ['overview', user, null, 'label=%00'],
    ['overview', user, null, 'label=&label=duplicate'],
    ['overview', user, null, 'label=' + 'x'.repeat(121)],
    ['members', null, null, 'user=' + user],
    ['members', null, null, 'user=' + user + '&role=owner'],
    ['members', null, null, 'user=' + user + '&role=editor&role=viewer'],
    ['issues', successor, 'schedule', ''],
    ['issues', successor, 'schedule', 'start='],
    ['issues', successor, 'schedule', 'finish='],
    ['issues', successor, 'schedule', 'start=&finish=&finish='],
    ['issues', successor, 'move', 'status=done&sprint=' + user + '&sprint=' + user],
  ];
  const edge = 'predecessor=' + user + '&successor=' + successor;
  for (const operation of ['', '&operation=invalid', '&operation=remove&operation=remove']) {
    cases.push(['dependencies', null, null, edge + operation]);
  }
  for (const [resource, item, action, body] of cases) {
    await assert.rejects(writeProject('owner', project.id, resource, item, action, new URLSearchParams(body)),
      { status: 400 });
  }
  await assert.rejects(readProject('owner', project.id, 'board', null, null, 'token',
    new URLSearchParams('sprint=&sprint=')), { status: 400 });
  assert.deepEqual(queries, Array.from({ length: cases.length + 1 }, () => [
    'BEGIN ISOLATION LEVEL READ COMMITTED',
    'SELECT id, owner_id, name FROM projects WHERE id = $1 FOR UPDATE',
    'ROLLBACK',
  ]).flat());
});

test('authenticated Workroom surfaces role and hides viewer write controls', () => {
  const project = { id: 'p', name: '<Project>', role: 'viewer' };
  const issue = { id: 'i', project_id: 'p', title: '<Issue>', status: 'in-progress', rank: 1,
    start_date: '2027-01-01', finish_date: '2027-01-02' };
  const dashboard = homePage('actor', 'token', [project]);
  assert.match(dashboard, /Workroom dashboard/);
  assert.match(dashboard, /Viewer/);
  assert.match(dashboard, /href="\/projects\/p\/overview"/);
  assert.match(dashboard, /href="\/search"/);
  assert.doesNotMatch(dashboard, /name="q"/);
  for (const view of ['backlog', 'board', 'gantt']) {
    const data = { project, view, issues: [issue], members: [], filters: [], milestones: [], dependencies: [] };
    const viewer = renderProject({ ...data, role: 'viewer' }, 'token');
    const editor = renderProject({ ...data, role: 'editor' }, 'token');
    assert.match(viewer, /<strong>Viewer<\/strong>/);
    assert.match(editor, /<strong>Editor<\/strong>/);
    assert.match(viewer, /&lt;Issue&gt;/);
    assert.doesNotMatch(viewer, /method="post"(?! action="\/language")/);
    assert.match(editor, /method="post"(?! action="\/language")/);
  }
});

test('Overview renders fixed-date milestones, progress, attention and a read-only viewer roster', () => {
  const data = {
    project: { id: 'p', name: '<Project>', brief: '<Brief>' },
    actor: 'reader-id', view: 'overview', role: 'viewer',
    counts: { open: 1, 'in-progress': 1, done: 1 },
    attention: [{ id: 'i', project_id: 'p', title: '<Issue>', finish_date: '2028-01-01', overdue: true, unassigned: true }],
    members: [
      { user_id: 'owner-id', role: 'owner', display_label: '<Same>' },
      { user_id: 'reader-id', role: 'viewer', display_label: '<Same>' },
    ],
    milestones: [
      { name: 'Later', due_date: '2028-03-01' },
      { name: 'Earlier', due_date: '2028-01-01' },
      { name: 'Oldest', due_date: '2027-12-01' },
      { name: 'Today milestone', due_date: '2028-02-01' },
    ],
    today: '2028-02-01',
  };
  const viewer = renderProject(data, 'token');
  assert.match(viewer, /aria-current="page">Overview.*>Backlog/);
  assert.match(viewer, /&lt;Brief&gt;/);
  assert.match(viewer, /33% complete/);
  assert.match(viewer, /&lt;Issue&gt;.*Overdue.*Unassigned/s);
  assert.match(viewer, /Upcoming milestones.*Today milestone.*Later.*Past milestones.*Oldest.*Earlier/s);
  assert.match(viewer, /&lt;Same&gt;.*owner-id.*&lt;Same&gt;.*You.*reader-id/s);
  assert.doesNotMatch(viewer, /method="post"(?! action="\/language")/);
  const owner = renderProject({ ...data, role: 'owner' }, 'token');
  assert.match(owner, /name="csrf" value="token"/);
  assert.match(owner, /name="brief"/);
  assert.match(owner, /name="label"/);
  const empty = renderProject({
    ...data, project: { id: 'p', name: 'Empty' }, counts: { open: 0, 'in-progress': 0, done: 0 },
    attention: [], milestones: [],
  }, 'token');
  assert.match(empty, /No project brief yet.*No issues yet.*No issues need attention.*No upcoming milestones.*No past milestones/s);
});

test('shared project reads keep each viewer’s greeting separate from project ownership', async t => {
  const project = { id: 'p', name: 'Shared', owner_id: 'owner' };
  t.mock.method(Pool.prototype, 'connect', async () => ({
    async query(sql) {
      if (sql.includes('FROM projects')) return { rows: [project] };
      if (sql.includes('FROM memberships')) return { rows: [{ role: 'viewer' }] };
      return { rows: [] };
    },
    release() {},
  }));
  const read = actor => readProject(actor, project.id, 'board', null, null, 'token',
    new URLSearchParams(), { given_name: actor });
  const [owner, viewer] = await Promise.all([read('owner'), read('viewer')]);
  assert.match(owner, /href="\/profile">Welcome, <bdi>owner<\/bdi>/);
  assert.match(viewer, /href="\/profile">Welcome, <bdi>viewer<\/bdi>/);
  assert.doesNotMatch(viewer, /Welcome, <bdi>owner/);
});
