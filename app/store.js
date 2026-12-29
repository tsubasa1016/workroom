import { Pool } from 'pg';

const pool = new Pool({
  host: 'db', port: 5432, database: 'pilot', user: 'pilot_app', password: process.env.PGPASSWORD,
  connectionTimeoutMillis: 3000, statement_timeout: 5000,
});
pool.on('error', () => console.error('Idle database connection failed.'));

export class HttpError extends Error {
  constructor(status) {
    super('Request failed');
    this.status = status;
  }
}

const visible = `(p.owner_id = $1 OR EXISTS (
  SELECT 1 FROM memberships m WHERE m.project_id = p.id AND m.user_id = $1
))`;

export function projectRole(actor, project, member) {
  if (!actor || !project) return null;
  if (project.owner_id === actor) return 'owner';
  return ['editor', 'viewer'].includes(member) ? member : null;
}

export function requireRole(role, allowed) {
  if (!role || !allowed.includes(role)) throw new HttpError(404);
}

async function transaction(work) {
  const db = await pool.connect();
  let destroy = false;
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch {
      destroy = true;
    }
    throw error;
  } finally {
    db.release(destroy);
  }
}

export async function currentSession(digest) {
  if (!digest) return null;
  const { rows } = await pool.query(
    'SELECT user_id FROM sessions WHERE digest = $1 AND expires_at > now()', [digest]);
  return rows[0]?.user_id ?? null;
}

export async function saveAttempt(digest, { state, nonce, verifier }) {
  await pool.query('DELETE FROM login_attempts WHERE expires_at <= now()');
  await pool.query(`INSERT INTO login_attempts VALUES ($1, $2, $3, $4, now() + interval '5 minutes')`,
    [digest, state, nonce, verifier]);
}

export async function consumeAttempt(digest) {
  const { rows } = await pool.query(`DELETE FROM login_attempts
    WHERE digest = $1 AND expires_at > now() RETURNING state, nonce, verifier`, [digest]);
  return rows[0];
}

export async function signIn({ identity, display }, digest, previousDigest) {
  await transaction(async db => {
    const { rows: [user] } = await db.query(`
      INSERT INTO identities (issuer, subject, given_name, full_name, preferred_username)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (issuer, subject) DO UPDATE SET given_name = EXCLUDED.given_name,
        full_name = EXCLUDED.full_name, preferred_username = EXCLUDED.preferred_username
      RETURNING id`, [...identity, display.given_name, display.name, display.preferred_username]);
    await db.query('DELETE FROM sessions WHERE expires_at <= now() OR digest = $1', [previousDigest]);
    await db.query(`INSERT INTO sessions VALUES ($1, $2, now() + interval '8 hours')`, [digest, user.id]);
  });
}

export async function signOut(digest, attemptDigest) {
  await transaction(async db => {
    await db.query('DELETE FROM sessions WHERE digest = $1', [digest]);
    if (attemptDigest) await db.query('DELETE FROM login_attempts WHERE digest = $1', [attemptDigest]);
  });
}

export async function home(actor) {
  const { rows } = await pool.query(`SELECT p.id, p.name, CASE WHEN p.owner_id = $1 THEN 'owner' ELSE m.role END AS role
    FROM projects p LEFT JOIN memberships m ON m.project_id = p.id AND m.user_id = $1
    WHERE p.owner_id = $1 OR m.user_id IS NOT NULL ORDER BY p.name, p.id`, [actor]);
  return rows;
}

export async function userDisplay(actor) {
  const { rows: [display] } = await pool.query(
    'SELECT given_name, full_name AS name, preferred_username FROM identities WHERE id = $1', [actor]);
  return display;
}

export async function assignedWork(actor) {
  const { rows } = await pool.query(`SELECT i.id, i.project_id, i.title, i.status, p.name AS project_name
    FROM issues i JOIN projects p ON p.id = i.project_id
    WHERE ${visible} AND i.assignee_id = $1 AND i.status IN ('open', 'in-progress')
    ORDER BY i.finish_date NULLS LAST, i.title, i.id LIMIT 10`, [actor]);
  return rows;
}

export async function searchIssues(actor, search) {
  if (!search) return [];
  const { rows } = await pool.query(`SELECT i.id, i.project_id, i.title, i.status, p.name AS project_name
    FROM issues i JOIN projects p ON p.id = i.project_id
    WHERE ${visible} AND strpos(lower(i.title), lower($2)) > 0
    ORDER BY i.title, i.id LIMIT 100`, [actor, search]);
  return rows;
}

export async function createProject(actor, name) {
  const { rows: [project] } = await pool.query(
    'INSERT INTO projects (owner_id, name) VALUES ($1, $2) RETURNING id', [actor, name]);
  return project.id;
}

export function inProject(actor, id, allowed, work) {
  return transaction(async db => {
    // All direct project operations share this lock. Read membership in the next
    // statement so a request that waited for a revoke sees its committed result.
    const { rows: [project] } = await db.query(
      'SELECT id, owner_id, name FROM projects WHERE id = $1 FOR UPDATE', [id]);
    let member;
    if (project && project.owner_id !== actor) {
      const result = await db.query('SELECT role FROM memberships WHERE project_id = $1 AND user_id = $2',
        [id, actor]);
      member = result.rows[0]?.role;
    }
    const role = projectRole(actor, project, member);
    requireRole(role, allowed);
    return work(db, project, role);
  });
}
