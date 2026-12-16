import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localized } from '../i18n.js';
import { csrfToken } from '../auth.js';
import { respond } from '../server.js';
import { renderProject } from '../ui.js';

const project = '/projects/11111111-1111-4111-8111-111111111111';
const unavailable = async () => { throw new Error('unavailable'); };

async function request(url, overrides = {}, method = 'GET') {
  const headers = { host: 'localhost:4327', origin: 'http://localhost:4327', cookie: 'pilot_session=' + 'a'.repeat(43) };
  const req = { method, url, headers };
  if (method === 'POST' && url === '/language') headers.origin = 'https://invalid.example';
  if (method === 'POST' && url === '/missing') {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    req.iterator = async function* () { yield Buffer.from('csrf=' + csrfToken('a'.repeat(43))); };
  }
  const response = {
    setHeader() {},
    writeHead(status) { this.status = status; },
    end(body) { this.body = body; },
  };
  await respond(req, response, {
    currentSession: async () => 'actor',
    userDisplay: unavailable,
    readProject: async (actor, id, resource, item, action, csrf, params, display) =>
      renderProject({ project: { id, name: 'Example' }, role: 'viewer', view: 'backlog', issues: [], filters: [] }, csrf, display),
    ...overrides,
  });
  return response;
}

for (const [url, status, method] of [[project, 200], ['/account-admin', 200], ['/missing', 404], ['/missing', 404, 'POST'], ['/projects', 415, 'POST']]) {
  test('rejected display lookup preserves verified navigation on ' + (method ?? 'GET') + ' ' + url, async () => {
    const result = await request(url, {}, method);
    assert.equal(result.status, status);
    assert.match(result.body, /href="\/profile">Welcome, <bdi>Workspace user<\/bdi>/);
  });
}

test('session and project failures retain their status and verified identity boundary', async () => {
  const session = await request(project, { currentSession: unavailable });
  assert.equal(session.status, 503);
  assert.doesNotMatch(session.body, /href="\/profile"/);
  const help = await request('/account-admin', { currentSession: async () => null });
  assert.equal(help.status, 200);
  assert.doesNotMatch(help.body, /href="\/profile"/);
  let projectRead = false;
  const domain = await request(project, { readProject: async () => {
    projectRead = true;
    throw new Error('project unavailable');
  } });
  assert.equal(projectRead, true);
  assert.equal(domain.status, 503);
  assert.match(domain.body, /Welcome, <bdi>Workspace user/);
});

test('concurrent requests keep named and fallback greetings separate', async () => {
  const [named, fallback] = await Promise.all([
    request(project, { userDisplay: async () => ({ given_name: 'Ada' }) }),
    request(project),
  ]);
  assert.match(named.body, /Welcome, <bdi>Ada</);
  assert.match(fallback.body, /Welcome, <bdi>Workspace user</);
  assert.doesNotMatch(fallback.body, /Ada/);
});

test('Chinese landing and errors keep invalid input, security denial and hidden resources distinct', async () => {
  const get = (url, overrides, method) => localized('pilot_language=zh-CN', url, () => request(url, overrides, method));
  assert.match((await get('/', { currentSession: async () => null })).body, /与团队一起规划项目、跟踪工作进度。/);
  for (const [url, method, status, title] of [
    ['/search?q=a&q=b', 'GET', 400, '请求无效，请检查后重试'],
    ['/language', 'POST', 403, '出于安全考虑，已拒绝此请求'],
    ['/missing', 'GET', 404, '无法访问此页面'],
  ]) {
    const result = await get(url, {}, method);
    assert.equal(result.status, status);
    assert.ok(result.body.includes('<h1>' + title + '</h1>'));
  }
});
