import { HttpError, inProject } from './store.js';
import { dateRange, dateValue, rankedMove } from './planning.js';
import { renderProject, statuses } from './ui.js';

export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const readers = ['owner', 'editor', 'viewer'];
const writers = ['owner', 'editor'];
const collections = ['epics', 'sprints', 'milestones'];
const views = ['overview', 'backlog', 'board', 'gantt', 'epics', 'sprints', 'members'];

export function required(fields, key, limit = 120) {
  const values = fields.getAll(key);
  const value = values[0]?.trim();
  if (values.length !== 1 || !value || value.length > limit || value.includes('\0')) throw new HttpError(400);
  return value;
}

function idValue(fields, key, optional = false) {
  if (optional && fields.getAll(key).length === 1 && fields.get(key) === '') return null;
  const id = required(fields, key);
  if (!uuid.test(id)) throw new HttpError(400);
  return id;
}

function statusValue(fields) {
  const status = required(fields, 'status');
  if (!statuses.includes(status)) throw new HttpError(400);
  return status;
}

async function rows(db, sql, values) {
  return (await db.query(sql, values)).rows;
}

async function one(db, sql, values) {
  const [row] = await rows(db, sql, values);
  if (!row) throw new HttpError(404);
  return row;
}

async function change(db, sql, values) {
  if ((await db.query(sql, values)).rowCount !== 1) throw new HttpError(404);
}

const issueFields = 'id, project_id, title, status, rank, start_date::text, finish_date::text, epic_id, sprint_id, assignee_id';

async function projectPeople(db, id, project) {
  return [{ user_id: project.owner_id, role: 'owner' }, ...await rows(db,
    'SELECT user_id, role FROM memberships WHERE project_id = $1 ORDER BY user_id', [id])];
}

async function readOverview(db, project, actor) {
  const id = project.id;
  const today = new Date().toISOString().slice(0, 10);
  const details = await one(db, 'SELECT brief, owner_display_label FROM projects WHERE id = $1', [id]);
  const members = [{ user_id: project.owner_id, role: 'owner', display_label: details.owner_display_label },
    ...await rows(db, `SELECT user_id, role, display_label FROM memberships
      WHERE project_id = $1 AND user_id <> $2 ORDER BY user_id`, [id, project.owner_id])];
  const counts = await one(db, `SELECT count(*) FILTER (WHERE status = 'open') AS open,
    count(*) FILTER (WHERE status = 'in-progress') AS "in-progress",
    count(*) FILTER (WHERE status = 'done') AS done FROM issues WHERE project_id = $1`, [id]);
  const attention = await rows(db, `SELECT id, project_id, title, finish_date::text,
    coalesce(finish_date < $2::date, false) AS overdue, assignee_id IS NULL AS unassigned
    FROM issues WHERE project_id = $1 AND status <> 'done'
      AND (finish_date < $2::date OR assignee_id IS NULL)
    ORDER BY overdue DESC, finish_date NULLS LAST, rank LIMIT 10`, [id, today]);
  const milestones = await rows(db, `SELECT id, name, due_date::text FROM milestones
    WHERE project_id = $1 ORDER BY due_date, id`, [id]);
  return { project: { ...project, brief: details.brief }, actor, today, counts, attention, milestones, members };
}

export function readProject(actor, id, resource, item, action, csrf, searchParams, display) {
  return inProject(actor, id, readers, async (db, project, role) => {
    const data = { project, role, view: resource ?? 'backlog' };
    if (action) throw new HttpError(404);
    if (item && resource === 'issues') {
      data.issue = await one(db, `SELECT ${issueFields} FROM issues WHERE project_id = $1 AND id = $2`, [id, item]);
      data.epics = await rows(db, 'SELECT id, name FROM epics WHERE project_id = $1 ORDER BY name, id', [id]);
      data.sprints = await rows(db, 'SELECT id, name FROM sprints WHERE project_id = $1 ORDER BY start_date, id', [id]);
      data.members = role === 'viewer' ? [] : await projectPeople(db, id, project);
      data.comments = await rows(db, `SELECT author_id, body, created_at FROM comments
        WHERE project_id = $1 AND issue_id = $2 ORDER BY created_at, id`, [id, item]);
      data.subtasks = await rows(db, `SELECT id, title, done FROM subtasks
        WHERE project_id = $1 AND issue_id = $2 ORDER BY title, id`, [id, item]);
    } else if (item && resource === 'filters') {
      data.filter = await one(db, 'SELECT name, status FROM filters WHERE project_id = $1 AND id = $2', [id, item]);
      data.issues = await rows(db, `SELECT ${issueFields} FROM issues WHERE project_id = $1 AND status = $2 ORDER BY rank`,
        [id, data.filter.status]);
    } else {
      if (item || !views.includes(data.view)) throw new HttpError(404);
      if (data.view === 'overview') Object.assign(data, await readOverview(db, project, actor));
      const sprintFilters = data.view === 'board' ? searchParams.getAll('sprint') : [];
      if (sprintFilters.length > 1) throw new HttpError(400);
      const [sprint] = sprintFilters;
      if (data.view === 'members' && role === 'owner') data.members = await projectPeople(db, id, project);
      if (['backlog', 'board', 'gantt', 'epics', 'sprints'].includes(data.view)) {
        data.issues = await rows(db, `SELECT ${issueFields} FROM issues WHERE project_id = $1 ORDER BY rank`, [id]);
      }
      if (data.view === 'backlog') {
        data.filters = await rows(db, 'SELECT id, name, status FROM filters WHERE project_id = $1 ORDER BY name, id', [id]);
      }
      if (data.view === 'epics') {
        data.epics = await rows(db, 'SELECT id, name FROM epics WHERE project_id = $1 ORDER BY name, id', [id]);
      }
      if (['board', 'sprints'].includes(data.view)) {
        data.sprints = await rows(db, `SELECT id, name, start_date::text, finish_date::text
          FROM sprints WHERE project_id = $1 ORDER BY start_date, id`, [id]);
      }
      if (sprint) {
        if (!data.sprints.some(entry => entry.id === sprint)) throw new HttpError(404);
        data.sprint = sprint;
        data.issues = data.issues.filter(issue => issue.sprint_id === sprint);
      }
      if (data.view === 'gantt') {
        data.milestones = await rows(db, `SELECT id, name, due_date::text FROM milestones
          WHERE project_id = $1 ORDER BY due_date, id`, [id]);
        data.dependencies = await rows(db, `SELECT predecessor_id, successor_id FROM dependencies
          WHERE project_id = $1 ORDER BY predecessor_id, successor_id`, [id]);
      }
    }
    return renderProject(data, csrf, display);
  });
}

async function writeMembership(db, project, item, action, fields) {
  if (item && action === 'remove') {
    await db.query('DELETE FROM memberships WHERE project_id = $1 AND user_id = $2', [project.id, item]);
    // A returning member is assigned explicitly again.
    await db.query('UPDATE issues SET assignee_id = NULL WHERE project_id = $1 AND assignee_id = $2 AND assignee_id <> $3',
      [project.id, item, project.owner_id]);
    return;
  }
  if (item || action) throw new HttpError(404);
  const user = idValue(fields, 'user');
  const role = required(fields, 'role');
  if (user === project.owner_id || !['editor', 'viewer'].includes(role)) throw new HttpError(400);
  await change(db, `INSERT INTO memberships (project_id, user_id, role)
    SELECT $1, id, $3 FROM identities WHERE id = $2
    ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`, [project.id, user, role]);
}

async function writeIssue(db, actor, project, item, action, fields) {
  const id = project.id;
  const path = '/projects/' + id;
  const issuePath = path + '/issues/' + item;
  if (!item && !action) {
    await db.query(`INSERT INTO issues (project_id, title, rank)
      SELECT $1, $2, coalesce(max(rank), 0) + 1 FROM issues WHERE project_id = $1`, [id, required(fields, 'title')]);
    return path;
  }
  if (!item) throw new HttpError(404);
  if (!action || action === 'move') {
    const sprint = action === 'move' && fields.has('sprint') ? idValue(fields, 'sprint') : null;
    await change(db, `UPDATE issues SET status = $3 WHERE project_id = $1 AND id = $2
      AND ($4::uuid IS NULL OR sprint_id = $4)`, [id, item, statusValue(fields), sprint]);
    return action === 'move' ? path + '/board' + (sprint ? '?sprint=' + sprint : '') : issuePath;
  }
  if (action === 'rank') {
    const entries = await rows(db, 'SELECT id, rank FROM issues WHERE project_id = $1 ORDER BY rank', [id]);
    const next = rankedMove(entries.map(entry => entry.id), item, required(fields, 'direction'));
    const changed = entries.flatMap((entry, index) => entry.id === next[index] ? [] : [{ id: next[index], rank: entry.rank }]);
    if (changed.length) {
      await db.query(`UPDATE issues i SET rank = r.rank
        FROM unnest($2::uuid[], $3::bigint[]) AS r(id, rank) WHERE i.project_id = $1 AND i.id = r.id`,
      [id, changed.map(entry => entry.id), changed.map(entry => entry.rank)]);
    }
    return path;
  }
  if (action === 'schedule') {
    await change(db, 'UPDATE issues SET start_date = $3, finish_date = $4 WHERE project_id = $1 AND id = $2',
      [id, item, ...dateRange(fields)]);
    return path + '/gantt';
  }
  await one(db, 'SELECT id FROM issues WHERE project_id = $1 AND id = $2', [id, item]);
  if (action === 'details') {
    const references = [];
    for (const [key, table] of [['epic', 'epics'], ['sprint', 'sprints']]) {
      const selected = idValue(fields, key, true);
      if (selected) await one(db, `SELECT id FROM ${table} WHERE project_id = $1 AND id = $2`, [id, selected]);
      references.push(selected);
    }
    const assignee = idValue(fields, 'assignee', true);
    if (assignee && assignee !== project.owner_id) {
      await one(db, 'SELECT user_id FROM memberships WHERE project_id = $1 AND user_id = $2', [id, assignee]);
    }
    await change(db, `UPDATE issues SET title = $3, epic_id = $4, sprint_id = $5, assignee_id = $6
      WHERE project_id = $1 AND id = $2`, [id, item, required(fields, 'title'), ...references, assignee]);
  } else if (action === 'comments') {
    await db.query('INSERT INTO comments (project_id, issue_id, author_id, body) VALUES ($1, $2, $3, $4)',
      [id, item, actor, required(fields, 'comment', 2000)]);
  } else if (action === 'subtasks') {
    if (fields.has('subtask')) {
      const done = required(fields, 'done');
      if (!['true', 'false'].includes(done)) throw new HttpError(400);
      await change(db, 'UPDATE subtasks SET done = $4 WHERE project_id = $1 AND issue_id = $2 AND id = $3',
        [id, item, idValue(fields, 'subtask'), done === 'true']);
    } else {
      await db.query('INSERT INTO subtasks (project_id, issue_id, title) VALUES ($1, $2, $3)',
        [id, item, required(fields, 'title')]);
    }
  } else {
    throw new HttpError(404);
  }
  return issuePath;
}

async function writeDependency(db, id, fields) {
  const operation = required(fields, 'operation');
  if (!['add', 'remove'].includes(operation)) throw new HttpError(400);
  const predecessor = idValue(fields, 'predecessor');
  const successor = idValue(fields, 'successor');
  const values = [id, predecessor, successor];
  if (operation === 'remove') {
    await change(db, 'DELETE FROM dependencies WHERE project_id = $1 AND predecessor_id = $2 AND successor_id = $3', values);
    return;
  }
  if (predecessor === successor) throw new HttpError(400);
  const scoped = await rows(db, 'SELECT id FROM issues WHERE project_id = $1 AND id IN ($2, $3)', values);
  if (scoped.length !== 2) throw new HttpError(404);
  const [cycle] = await rows(db, `WITH RECURSIVE reachable(id) AS (
    SELECT $3::uuid UNION SELECT d.successor_id FROM dependencies d JOIN reachable r ON r.id = d.predecessor_id
    WHERE d.project_id = $1
  ) SELECT id FROM reachable WHERE id = $2`, values);
  if (cycle) throw new HttpError(400);
  await db.query('INSERT INTO dependencies VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', values);
}

function optionalText(fields, key, limit) {
  const values = fields.getAll(key);
  const value = values[0]?.trim();
  if (values.length !== 1 || value.length > limit || value.includes('\0')) throw new HttpError(400);
  return value || null;
}

async function writeOverview(db, project, item, action, fields) {
  if (action) throw new HttpError(404);
  if (!item) {
    await change(db, 'UPDATE projects SET brief = $2 WHERE id = $1',
      [project.id, optionalText(fields, 'brief', 2000)]);
  } else {
    const label = optionalText(fields, 'label', 120);
    if (item === project.owner_id) {
      await change(db, 'UPDATE projects SET owner_display_label = $2 WHERE id = $1', [project.id, label]);
    } else {
      await change(db, 'UPDATE memberships SET display_label = $3 WHERE project_id = $1 AND user_id = $2',
        [project.id, item, label]);
    }
  }
}

export function writeProject(actor, id, resource, item, action, fields) {
  return inProject(actor, id, ['members', 'overview'].includes(resource) ? ['owner'] : writers, async (db, project) => {
    const path = '/projects/' + id;
    if (resource === 'overview') {
      await writeOverview(db, project, item, action, fields);
      return path + '/overview';
    }
    if (resource === 'members') {
      await writeMembership(db, project, item, action, fields);
      return path + '/members';
    }
    if (resource === 'issues') return writeIssue(db, actor, project, item, action, fields);
    if (resource === 'milestones' && item && action === 'remove') {
      await change(db, 'DELETE FROM milestones WHERE project_id = $1 AND id = $2', [id, item]);
      return path + '/gantt';
    }
    if (resource === 'milestones' && item && !action) {
      const date = dateValue(fields, 'date');
      if (!date) throw new HttpError(400);
      await change(db, 'UPDATE milestones SET name = $3, due_date = $4 WHERE project_id = $1 AND id = $2',
        [id, item, required(fields, 'name'), date]);
      return path + '/gantt';
    }
    if (item || action) throw new HttpError(404);
    if (resource === 'filters') {
      await db.query('INSERT INTO filters (project_id, name, status) VALUES ($1, $2, $3)',
        [id, required(fields, 'name'), statusValue(fields)]);
    } else if (collections.includes(resource)) {
      const values = [id, required(fields, 'name')];
      if (resource === 'epics') await db.query('INSERT INTO epics (project_id, name) VALUES ($1, $2)', values);
      if (resource === 'sprints') {
        const dates = dateRange(fields);
        if (!dates[0]) throw new HttpError(400);
        await db.query('INSERT INTO sprints (project_id, name, start_date, finish_date) VALUES ($1, $2, $3, $4)',
          [...values, ...dates]);
      }
      if (resource === 'milestones') {
        const date = dateValue(fields, 'date');
        if (!date) throw new HttpError(400);
        await db.query('INSERT INTO milestones (project_id, name, due_date) VALUES ($1, $2, $3)', [...values, date]);
      }
      return path + (resource === 'milestones' ? '/gantt' : '/' + resource);
    } else if (resource === 'dependencies') {
      await writeDependency(db, id, fields);
      return path + '/gantt';
    } else {
      throw new HttpError(404);
    }
    return path;
  });
}
