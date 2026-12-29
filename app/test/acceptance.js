// Test only, from app/ on a disposable Linux host with free loopback ports 4327 and 8187.
// Pre-stage pinned images, system Compose and locked dependencies. No pulls or builds.
// node test/acceptance.js --throwaway --restart
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { appOrigin, callback, issuer, companyMode, validateRealm } from '../auth.js';

const idp = new URL(issuer).origin;
const timeout = 10000;
const suffix = randomBytes(8).toString('hex');
let stage = 'acceptance configuration';

function check(condition) {
  if (!condition) throw new Error('Acceptance condition failed');
}

function target(location, base) {
  check(location);
  const url = new URL(location, base);
  check([idp, appOrigin].includes(url.origin) && !url.username && !url.password);
  return url;
}

async function request(url, options = {}) {
  return fetch(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
}

// The test browser flow has host-only cookies. Store them in memory separately per browser.
function browser() {
  const hosts = new Map();
  return async (path, { fields, origin, expected = 200, referrerPolicy, noStore } = {}) => {
    const url = target(path, appOrigin);
    const jar = hosts.get(url.hostname) ?? new Map();
    hosts.set(url.hostname, jar);
    const headers = new Headers();
    if (jar.size) headers.set('Cookie', [...jar].map(([name, value]) => name + '=' + value).join('; '));
    if (origin) headers.set('Origin', origin);
    const response = await request(url, {
      method: fields ? 'POST' : 'GET', headers, body: fields && new URLSearchParams(fields),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair, ...attributes] = cookie.split(';');
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (!value || attributes.some(attribute => attribute.trim().toLowerCase() === 'max-age=0')) jar.delete(name);
      else jar.set(name, value);
    }
    check((Array.isArray(expected) ? expected : [expected]).includes(response.status));
    if (referrerPolicy) check(response.headers.get('referrer-policy') === referrerPolicy);
    if (noStore) check(response.headers.get('cache-control') === 'no-store');
    return { status: response.status, body: await response.text(), location: response.headers.get('location') };
  };
}

function field(body, pattern) {
  const value = pattern.exec(body)?.[1];
  check(value);
  return value;
}

const hasWorkForm = body => /method="post"(?! action="\/language")/.test(body);

function csrf(body) {
  return field(body, /name="csrf" value="([a-f0-9]{64})"/);
}

function entityPath(body, root) {
  const path = field(body, new RegExp(`href="(${root}/[a-f0-9-]{36})"`));
  return path;
}

function editableInput(form, name, type) {
  return (form.match(/<input\b[^>]*>/gi) ?? []).some(input =>
    new RegExp(`\\sname="${name}"(?=\\s|/?>)`, 'i').test(input) &&
    new RegExp(`\\stype="${type}"(?=\\s|/?>)`, 'i').test(input) &&
    !/\s(?:readonly|disabled|hidden)(?=\s|=|\/?>)/i.test(input));
}

async function switchLanguage(jar, path, language) {
  const page = (await jar(path)).body;
  check(page.includes('action="/language"') && page.includes('value="en" lang="en"') &&
    page.includes('value="zh-CN" lang="zh-CN"'));
  const returnTo = field(page, /name="returnTo" value="([^"]+)"/);
  check(returnTo === path);
  const result = await jar('/language', { fields: { language, returnTo }, origin: appOrigin, expected: 303 });
  check(result.location === path);
  const { body } = await jar(result.location);
  check(body.includes('<html lang="' + language + '">'));
  return body;
}

async function login(jar, user, { switchAccount = false, language = 'en' } = {}) {
  const { location } = await jar('/login', { fields: {}, origin: appOrigin, expected: 303 });
  const authUrl = target(location, appOrigin);
  check(authUrl.origin === idp && authUrl.searchParams.get('response_type') === 'code' &&
    authUrl.searchParams.get('code_challenge_method') === 'S256' &&
    authUrl.searchParams.get('scope') === 'openid profile' && authUrl.searchParams.has('state') && authUrl.searchParams.has('nonce'));
  check(authUrl.searchParams.get('ui_locales') === language);
  if (switchAccount) check(authUrl.searchParams.get('prompt') === 'login');
  let pageUrl = authUrl;
  const { body: loginPage } = await jar(pageUrl);
  const loginForm = /(<form\b[^>]*\bid="kc-form-login"[^>]*>[\s\S]*?<\/form>)/i;
  let form = loginForm.exec(loginPage)?.[1] ?? '';
  if (switchAccount && !editableInput(form, 'username', 'text')) {
    const link = field(loginPage, /(<a\b[^>]*\bid="reset-login"[^>]*>)/i);
    const restartUrl = target(field(link, /\shref="([^"]+)"/i).replace(/&amp;|&#38;|&#x26;/gi, '&'), pageUrl);
    check(restartUrl.origin === idp && restartUrl.pathname === '/realms/pilot/login-actions/restart');
    pageUrl = restartUrl;
    const restarted = await jar(pageUrl, { expected: [200, 302] });
    if (restarted.status === 302) {
      pageUrl = target(restarted.location, restartUrl);
      check(pageUrl.origin === idp && pageUrl.pathname === '/realms/pilot/login-actions/authenticate');
      const { body } = await jar(pageUrl);
      form = field(body, loginForm);
    } else {
      form = field(restarted.body, loginForm);
    }
  }
  const formTag = field(form, /^(<form\b[^>]*>)/i);
  check(/\smethod="post"/i.test(formTag));
  check(editableInput(form, 'username', 'text') && editableInput(form, 'password', 'password'));
  const action = field(formTag, /\saction="([^"]+)"/i).replace(/&amp;|&#38;|&#x26;/gi, '&');
  const actionUrl = target(action, pageUrl);
  check(actionUrl.origin === idp && actionUrl.pathname === '/realms/pilot/login-actions/authenticate');
  const submitted = await jar(actionUrl, {
    fields: { username: user.username, password: user.password, credentialId: '' },
    origin: idp, expected: [302, 303],
  });
  const redirect = target(submitted.location, idp);
  check(redirect.origin + redirect.pathname === callback && redirect.searchParams.has('code'));
  await browser()(redirect, { expected: 400, referrerPolicy: 'no-referrer' }); // Same redirect without the initiating jar.
  const completed = await jar(redirect, { expected: 303, referrerPolicy: 'no-referrer' });
  check(completed.location === '/');
  await jar(redirect, { expected: 400, referrerPolicy: 'no-referrer' }); // Single-use callback.
  const { body } = await jar('/');
  if (language === 'zh-CN') {
    check(body.includes('我的工作台') && body.includes('欢迎，<bdi>' + user.firstName));
    await switchLanguage(jar, '/', 'en');
  }
  const english = language === 'en' ? body : (await jar('/')).body;
  check(english.includes('Workroom dashboard') && english.includes('Workspace user'));
  const greeting = new RegExp('<a[^>]*href="/profile"[^>]*>Welcome, <bdi>' + user.firstName + '</bdi></a>');
  check(greeting.test(english) && greeting.test((await jar('/search')).body));
  return { id: field(body, /id="app-id">([a-f0-9-]{36})</), csrf: csrf(body) };
}

const usersCreated = [];
let adminToken;
let adminPassword;

async function authenticateAdmin() {
  const response = await request(idp + '/realms/master/protocol/openid-connect/token', {
    method: 'POST', body: new URLSearchParams({
      client_id: 'admin-cli', grant_type: 'password', username: 'pilot-bootstrap', password: adminPassword,
    }),
  });
  check(response.ok);
  adminToken = (await response.json()).access_token;
  check(typeof adminToken === 'string' && adminToken.length > 0);
}

async function admin(path, method, body) {
  return request(idp + '/admin/realms/pilot/users' + path, {
    method,
    headers: { Authorization: 'Bearer ' + adminToken, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
}

async function provision(label) {
  const username = `${label}-${suffix}`;
  const firstName = label === 'owner' ? 'SyntheticOwner' : 'SyntheticMember';
  const password = randomBytes(32).toString('base64url');
  const response = await admin('', 'POST', {
    username, enabled: true, emailVerified: true,
    firstName, lastName: 'Pilot',
    email: `${username}@example.invalid`,
    credentials: [{ type: 'password', value: password, temporary: false }],
  });
  check(response.status === 201);
  const url = target(response.headers.get('location'), idp);
  check(url.pathname.startsWith('/admin/realms/pilot/users/'));
  const id = url.pathname.split('/').at(-1);
  check(/^[a-f0-9-]{36}$/.test(id));
  usersCreated.push(id);
  return { username, password, firstName };
}

function post(jar, path, identity, fields = {}, expected = 303) {
  const body = new URLSearchParams(fields);
  if (!body.has('csrf')) body.set('csrf', identity.csrf);
  return jar(path, { fields: body, origin: appOrigin, expected });
}

const hasLink = (body, path) => body.includes(`<a href="${path}">`);

async function requireHidden(jar, identity, { project, issue, filter }, search) {
  for (const path of [project, issue, filter, ...['overview', 'board', 'gantt', 'epics', 'sprints', 'members']
    .map(view => project + '/' + view)]) await jar(path, { expected: 404 });
  check(!hasLink((await jar(search)).body, issue));
  const dashboard = (await jar('/')).body;
  check(!hasLink(dashboard, project + '/overview') && !hasLink(dashboard, project));
  await post(jar, project + '/overview', identity, { brief: 'Denied brief' }, 404);
  await post(jar, project + '/overview/' + identity.id, identity, { label: 'Denied label' }, 404);
  await post(jar, issue, identity, { status: 'done' }, 404);
  await post(jar, issue + '/schedule', identity, { start: '2028-01-01', finish: '2028-01-02' }, 404);
  await post(jar, issue + '/rank', identity, { direction: 'top' }, 404);
  await post(jar, project + '/issues', identity, { title: 'Denied creation' }, 404);
  await post(jar, project + '/filters', identity, { name: 'Denied filter', status: 'open' }, 404);
  await post(jar, project + '/members', identity, { user: identity.id, role: 'editor' }, 404);
  await post(jar, project + '/members/' + identity.id + '/remove', identity, {}, 404);
}

let runtime;
function compose(...args) {
  execFileSync('docker', ['--host', 'unix:///var/run/docker.sock', 'compose', '--env-file', '/dev/null',
    '-f', 'compose.acceptance.yaml', '-p', 'workroom-acceptance-' + suffix, ...args], {
    cwd: fileURLToPath(new URL('./', import.meta.url)),
    env: { PATH: process.env.PATH, HOME: runtime, ACCEPTANCE_DIR: runtime },
    stdio: 'ignore',
    timeout: 120000,
  });
}

function startStack() {
  compose('up', '-d', '--pull', 'never', '--no-build');
}

async function prepareStack() {
  check(!companyMode);
  await validateRealm();
  runtime = await mkdtemp('/tmp/workroom-acceptance-');
  const secret = () => randomBytes(32).toString('hex');
  const app = secret();
  const keycloak = secret();
  adminPassword = secret();
  const save = (name, data) => writeFile(runtime + '/' + name, data, { flag: 'wx', mode: 0o600 });
  await save('db.env', `POSTGRES_PASSWORD=${secret()}\nPILOT_APP_PASSWORD=${app}\nPILOT_KEYCLOAK_PASSWORD=${keycloak}\n`);
  await save('idp.env', `KC_BOOTSTRAP_ADMIN_USERNAME=pilot-bootstrap\nKC_BOOTSTRAP_ADMIN_PASSWORD=${adminPassword}\nKC_DB_PASSWORD=${keycloak}\n`);
  await save('app.env', `PGPASSWORD=${app}\n`);
  startStack();
}

async function waitForStack() {
  const deadline = Date.now() + 120000;
  do {
    try {
      const [discovery, app] = await Promise.all([
        request(issuer + '/.well-known/openid-configuration'),
        request(appOrigin + '/'),
      ]);
      const metadata = await discovery.json();
      const body = await app.text();
      if (discovery.ok && metadata.issuer === issuer && app.ok && body.includes('action="/login"')) return;
    } catch {
      // Connections and HTTP responses can fail while the services start.
    }
    await delay(1000);
  } while (Date.now() < deadline);
  check(false);
}

const [mode, option, ...extra] = process.argv.slice(2);
const restart = option === '--restart';

try {
  check(mode === '--throwaway' && (option === undefined || restart) && extra.length === 0);
  await prepareStack();

  stage = 'initial discovery and app readiness';
  await waitForStack();

  stage = 'throwaway Keycloak administrator authentication';
  await authenticateAdmin();

  stage = 'synthetic user provisioning and browser authorization code';
  const ownerUser = await provision('owner');
  const memberUser = await provision('member');
  const owner = browser();
  const member = browser();
  const a = await login(owner, ownerUser);
  const b = await login(member, memberUser);
  check(a.id !== b.id);
  stage = 'fresh private profiles';
  for (const [jar, self, user, otherId, otherUser] of [
    [owner, a, ownerUser, b.id, memberUser], [member, b, memberUser, a.id, ownerUser],
  ]) {
    const { body } = await jar('/profile', { noStore: true });
    check(body.includes(self.id) && body.includes(user.firstName + ' Pilot') && body.includes(user.username) &&
      body.includes('Workspace user') && body.includes('You have no projects yet.') &&
      body.includes('No unfinished work is assigned to you.') && body.includes('action="/logout"') &&
      !body.includes(otherId) && !body.includes(otherUser.username) && !body.includes('@example.invalid'));
    check((await jar('/profile?user=' + otherId)).body === body);
    await jar('/profile/' + otherId, { expected: 404 });
    await post(jar, '/profile', self, { user: otherId }, 404);
  }
  const title = 'Access check ' + suffix;
  const search = '/search?q=' + encodeURIComponent(title);

  stage = 'unauthenticated and CSRF denial';
  const anonymous = browser();
  const landing = await anonymous('/', { referrerPolicy: 'same-origin' });
  check(landing.body.includes('<html lang="en">') && landing.body.includes('aria-label="Language"'));
  check((await switchLanguage(anonymous, '/', 'zh-CN')).includes('使用 Keycloak 登录'));
  check((await anonymous('/')).body.includes('与团队一起规划项目、跟踪工作进度。'));
  check((await anonymous('/account-admin')).body.includes('账户管理'));
  check((await anonymous('/profile', { expected: 401 })).body.includes('请先登录'));
  for (const returnTo of ['//example.invalid', '/callback?code=x', '/logout', '/login', '/profile/../search']) {
    const denied = await anonymous('/language', { fields: { language: 'en', returnTo }, origin: appOrigin, expected: 400 });
    check(!denied.location);
  }
  for (const fields of [{ language: 'zh', returnTo: '/' }, { language: 'en' },
    [['language', 'en'], ['language', 'en'], ['returnTo', '/']]]) {
    await anonymous('/language', { fields, origin: appOrigin, expected: 400 });
  }
  for (const origin of [undefined, idp]) {
    await anonymous('/language', { fields: { language: 'en', returnTo: '/' }, origin, expected: 403 });
  }
  check((await anonymous('/')).body.includes('<html lang="zh-CN">'));
  await anonymous('/profile', { expected: 401, noStore: true });
  await anonymous('/search', { expected: 401 });
  await anonymous('/projects', { fields: { name: title }, origin: appOrigin, expected: 401 });
  await anonymous('/callback', { expected: 400, referrerPolicy: 'no-referrer' });
  await anonymous('/login', { fields: {}, expected: 403 });
  await anonymous('/login', { fields: {}, origin: 'null', expected: 403 });
  await owner('/projects', { fields: { name: title, csrf: a.csrf }, origin: idp, expected: 403 });
  await post(owner, '/projects', b, { name: title }, 403);
  await post(owner, '/projects', a, { name: title, csrf: '' }, 403);

  stage = 'project, issue and shared filter creation';
  async function createProject(jar, identity, name) {
    const { location } = await post(jar, '/projects', identity, { name });
    check(/^\/projects\/[a-f0-9-]{36}\/overview$/.test(location));
    return location.slice(0, -'/overview'.length);
  }
  const project = await createProject(owner, a, 'Owner project ' + suffix);
  const other = await createProject(member, b, 'Member project ' + suffix);
  const sibling = await createProject(owner, a, 'Unshared project ' + suffix);
  const overview = project + '/overview';
  const emptyOverview = (await owner(overview)).body;
  for (const text of ['No project brief yet.', 'No issues yet.', 'No issues need attention.',
    'No upcoming milestones.', 'No past milestones.', 'No display label']) check(emptyOverview.includes(text));
  await anonymous(overview, { expected: 401 });
  await post(owner, project + '/issues', a, { title });
  await post(owner, project + '/filters', a, { name: 'Open work', status: 'open' });
  await post(owner, sibling + '/issues', a, { title: title + ' unshared' });
  await post(owner, sibling + '/filters', a, { name: 'Unshared work', status: 'open' });
  const { body } = await owner(project);
  const issue = entityPath(body, project + '/issues');
  const filter = entityPath(body, project + '/filters');
  const secondTitle = 'Second issue ' + suffix;
  await post(owner, project + '/issues', a, { title: secondTitle });
  const secondIssue = entityPath((await owner('/search?q=' + encodeURIComponent(secondTitle))).body, project + '/issues');
  const siblingPage = (await owner(sibling)).body;
  const siblingIssue = entityPath(siblingPage, sibling + '/issues');
  const siblingFilter = entityPath(siblingPage, sibling + '/filters');
  const shared = { project, issue, filter };
  const unshared = { project: sibling, issue: siblingIssue, filter: siblingFilter };
  stage = 'localized search and independent browsers';
  const translated = await switchLanguage(owner, search, 'zh-CN');
  check(translated.includes('搜索工作项') && translated.includes('>' + title + '</a>'));
  const chineseProfile = (await owner('/profile')).body;
  check(chineseProfile.includes('个人资料') && chineseProfile.includes('分配给我的未完成工作项'));
  check((await owner('/search')).body.includes('输入完整或部分标题，搜索您有权查看的工作项。'));
  check((await member('/profile')).body.includes('Your profile'));
  await post(owner, issue + '/comments', a, { comment: 'Comments' });
  const localizedIssue = (await owner(issue)).body;
  check(localizedIssue.includes('工作项详情') && localizedIssue.includes('<h2>评论</h2>') &&
    localizedIssue.includes('<p class="plain-text">Comments</p>'));
  await switchLanguage(owner, search, 'en');
  const ownerSearch = (await owner(search)).body;
  check(hasLink(ownerSearch, issue) && hasLink(ownerSearch, siblingIssue));
  await owner(search + '&q=', { expected: 400 });
  const legacySearch = '/?q=' + encodeURIComponent(title);
  const { location: legacyLocation } = await owner(legacySearch, { expected: 303 });
  const legacyTarget = target(legacyLocation, appOrigin);
  check(legacyTarget.origin === appOrigin && legacyTarget.pathname === '/search');
  check(legacyTarget.searchParams.get('q') === title);
  check(legacyLocation === '/search?' + new URLSearchParams({ q: title }));
  check((await owner('/?q=%2F%2Fexample.invalid%2F', { expected: 303 })).location ===
    '/search?q=%2F%2Fexample.invalid%2F');
  await owner(legacySearch + '&q=', { expected: 400 });
  await owner('/search?q=%00', { expected: 400 });
  await owner('/search?q=' + 'x'.repeat(121), { expected: 400 });
  check((await owner('/search?q=%3Ctag%3E')).body.includes('value="&lt;tag&gt;"'));
  check((await owner('/search?q=unmatched-' + suffix)).body.includes('No issues found.'));
  const dashboard = (await owner('/')).body;
  check(hasLink(dashboard, '/search') && hasLink(dashboard, overview) &&
    !dashboard.includes('name="q"') && !hasLink(dashboard, issue));
  check(body.includes('aria-current="page">Backlog'));

  check(hasLink((await owner(filter)).body, issue));
  check(hasLink((await owner(siblingFilter)).body, siblingIssue));
  await anonymous(issue, { expected: 401 });

  stage = 'membership and direct-access isolation';
  await requireHidden(member, b, shared, search);
  await post(owner, project + '/members', a, { user: '00000000-0000-0000-0000-000000000000', role: 'editor' }, 404);
  await post(owner, project + '/members', a, { user: b.id, role: 'editor' });
  check((await owner('/')).body.includes('<strong>Owner</strong>'));
  check((await member('/')).body.includes('<strong>Editor</strong>'));
  const grantedProject = (await member(project)).body;
  const grantedFilter = (await member(filter)).body;
  function checkGreeting(html, user, prefix = 'Welcome, ') {
    const links = html.match(/<a[^>]*href="\/profile"[^>]*>.*?<\/a>/g);
    check(links?.length === 1 && links[0].endsWith('>' + prefix + '<bdi>' + user.firstName + '</bdi></a>'));
  }
  checkGreeting((await owner(project)).body, ownerUser);
  for (const html of [grantedProject, grantedFilter, (await member(issue)).body,
    (await member('/account-admin')).body, (await member(sibling, { expected: 404 })).body]) {
    checkGreeting(html, memberUser);
  }
  checkGreeting(await switchLanguage(member, project, 'zh-CN'), memberUser, '欢迎，');
  checkGreeting(await switchLanguage(member, project, 'en'), memberUser);
  check(grantedProject.includes('<strong>Editor</strong>') && hasWorkForm(grantedProject));
  check(hasLink(grantedProject, issue) && hasLink(grantedProject, filter));
  check(hasLink((await member(search)).body, issue));
  check(hasLink(grantedFilter, issue) && !hasLink(grantedFilter, siblingIssue));
  await requireHidden(member, b, unshared, search);
  const mismatchedIssue = siblingIssue.replace(sibling, project);
  await member(mismatchedIssue, { expected: 404 });
  await post(member, mismatchedIssue, b, { status: 'done' }, 404);
  await member(siblingFilter.replace(sibling, project), { expected: 404 });
  await member(issue.replace(project, other), { expected: 404 });
  await post(member, issue.replace(project, other), b, { status: 'done' }, 404);
  await post(member, project + '/members', b, { user: a.id, role: 'viewer' }, 404);
  await post(member, project + '/members/' + b.id + '/remove', b, {}, 404);
  stage = 'owner brief and project-scoped roster edits';
  const brief = '<Project brief ' + suffix + '>';
  const label = '<Shared label ' + suffix + '>';
  const escapedBrief = brief.replace('<', '&lt;').replace('>', '&gt;');
  const escapedLabel = label.replace('<', '&lt;').replace('>', '&gt;');
  await post(owner, overview, a, { brief, csrf: '' }, 403);
  await post(owner, overview, a, [['brief', brief], ['brief', 'duplicate']], 400);
  await post(owner, overview, a, { brief: 'x'.repeat(2001) }, 400);
  await post(owner, overview, a, { brief });
  await post(owner, overview, a, { brief: '' });
  check((await owner(overview)).body.includes('No project brief yet.'));
  await post(owner, overview, a, { brief });
  await post(owner, overview + '/' + a.id, a, { label });
  await post(owner, overview + '/' + b.id, a, { label });
  const reopened = (await owner(overview)).body.split('<details class="overview-edit"><summary>Edit overview</summary>')[1];
  check(reopened?.includes(escapedBrief + '</textarea>'));
  for (const user of [a, b]) {
    const fields = reopened.split('action="' + overview + '/' + user.id + '"')[1]?.split('</form>')[0];
    check(fields?.includes('<code>' + user.id + '</code>') && fields.includes('value="' + escapedLabel + '"'));
  }
  await post(owner, overview + '/' + b.id, a, { label, csrf: '' }, 403);
  await post(owner, overview + '/' + b.id, a, [['label', label], ['label', 'duplicate']], 400);
  await post(owner, sibling + '/overview/' + b.id, a, { label }, 404);
  await post(member, overview, b, { brief: 'Editor write' }, 404);
  await post(member, overview + '/' + b.id, b, { label: 'Editor write' }, 404);
  const editorOverview = (await member(overview)).body;
  check(editorOverview.includes(escapedBrief) && editorOverview.split(escapedLabel).length === 3 &&
    editorOverview.split('App ID <code>' + a.id).length === 2 && editorOverview.includes(b.id) &&
    editorOverview.includes(' · You') && !hasWorkForm(editorOverview));
  for (const isolated of [(await member(other + '/overview')).body, (await owner(sibling + '/overview')).body]) {
    check(!isolated.includes(escapedBrief) && !isolated.includes(escapedLabel));
  }

  stage = 'editor ranking, board moves, and Gantt date persistence';
  await post(member, project + '/issues', b, { title: 'Editor-created ' + suffix });
  await post(member, secondIssue + '/rank', b, { direction: 'top' });
  const backlog = (await owner(project)).body;
  check(hasLink(backlog, secondIssue) && hasLink(backlog, issue));
  check(backlog.indexOf(secondIssue) < backlog.indexOf(issue));
  await post(member, issue + '/move', b, { status: 'in-progress' });
  const board = (await owner(project + '/board')).body;
  check(board.includes('In progress <span class="count">(1)</span>'));
  check(hasLink(board, issue));
  check((await owner(issue)).body.includes('<strong>in-progress</strong>'));
  check(!hasLink((await owner(filter)).body, issue));
  await post(member, issue + '/schedule', b, { start: '2028-02-30', finish: '2028-03-02' }, 400);
  await post(member, issue + '/schedule', b, { start: '2028-02-29', finish: '2028-03-02' });
  const ganttPath = project + '/gantt';
  const scheduled = (await owner(ganttPath)).body;
  check(scheduled.includes('2028-02-29 to 2028-03-02'));
  for (const fields of [{}, { start: '' }, { finish: '' },
    [['start', '2028-02-29'], ['start', '2028-02-29'], ['finish', '2028-03-02']]]) {
    await post(member, issue + '/schedule', b, fields, 400);
    check((await owner(ganttPath)).body === scheduled);
  }
  await post(member, issue + '/schedule', b, { start: '', finish: '' });
  check(!(await owner(ganttPath)).body.includes('2028-02-29 to 2028-03-02'));
  await post(member, issue + '/schedule', b, { start: '2028-02-29', finish: '2028-03-02' });

  stage = 'scoped planning, issue details and dependency cycle denial';
  const sprintName = 'Planning sprint ' + suffix;
  await post(member, project + '/sprints', b, { name: sprintName, start: '2028-02-29', finish: '2028-03-02' });
  const sprintPage = (await owner(project + '/sprints')).body;
  check(sprintPage.includes(sprintName));
  const sprint = field(sprintPage, /board\?sprint=([a-f0-9-]{36})/);
  await post(member, project + '/epics', b, { name: 'Planning epic ' + suffix });
  const issuePage = (await owner(issue)).body;
  const epic = field(issuePage, /<select name="epic"><option value="">None<\/option><option value="([a-f0-9-]{36})"/);
  const details = { title, epic, sprint, assignee: b.id };
  await post(member, issue + '/details', b, details);
  stage = 'assigned unfinished work on the private profile';
  const assignedProfile = (await member('/profile')).body;
  check(hasLink(assignedProfile, overview) && hasLink(assignedProfile, issue) &&
    assignedProfile.includes('<strong>Editor</strong>') && assignedProfile.includes('In progress') &&
    assignedProfile.includes('Owner project ' + suffix) && !hasLink(assignedProfile, secondIssue) &&
    !hasLink(assignedProfile, sibling + '/overview') && !hasLink((await owner('/profile')).body, issue));
  const ownerProfile = (await owner('/profile')).body;
  check(hasLink(ownerProfile, overview) && hasLink(ownerProfile, sibling + '/overview') &&
    ownerProfile.includes('<strong>Owner</strong>') && !hasLink(ownerProfile, other + '/overview'));
  await post(owner, issue, a, { status: 'done' });
  check(!hasLink((await member('/profile')).body, issue));
  await post(owner, issue, a, { status: 'in-progress' });
  await post(member, secondIssue + '/move', b, { status: 'done', sprint }, 404);
  await post(member, issue.replace(project, other) + '/details', b, details, 404);
  const scoped = project + '/board?sprint=' + sprint;
  const chineseBoard = await switchLanguage(owner, scoped, 'zh-CN');
  checkGreeting(chineseBoard, ownerUser, '欢迎，');
  check(chineseBoard.includes('按迭代筛选') && hasLink(chineseBoard, issue) && !hasLink(chineseBoard, secondIssue));
  await switchLanguage(owner, scoped, 'en');
  const sprintBoard = (await owner(project + '/board?sprint=' + sprint)).body;
  check(hasLink(sprintBoard, issue) && !hasLink(sprintBoard, secondIssue));
  await owner(project + '/board?sprint=' + sprint + '&sprint=' + sprint, { expected: 400 });
  await post(member, issue + '/move', b, [['status', 'done'], ['sprint', sprint], ['sprint', sprint]], 400);
  check((await owner(project + '/board?sprint=' + sprint)).body === sprintBoard);
  await member(other + '/board?sprint=' + sprint, { expected: 404 });
  await post(member, issue + '/comments', b, { comment: 'Planning comment <test>' });
  await post(member, issue + '/subtasks', b, { title: 'Planning subtask ' + suffix });
  const updatedIssue = (await owner(issue)).body;
  check(updatedIssue.includes('Planning comment &lt;test&gt;') && updatedIssue.includes('Planning subtask ' + suffix));
  const subtask = field(updatedIssue, /name="subtask" value="([a-f0-9-]{36})"/);
  await post(member, issue + '/subtasks', b, { subtask, done: 'true' });
  check((await owner(issue)).body.includes('Planning subtask ' + suffix + ' · Done'));
  await post(member, project + '/milestones', b, { name: 'Planning milestone ' + suffix, date: '2028-03-02' });
  const predecessor = secondIssue.split('/').at(-1);
  const successor = issue.split('/').at(-1);
  const dependencies = project + '/dependencies';
  const edge = { predecessor, successor };
  const withoutEdge = (await owner(ganttPath)).body;
  for (const fields of [edge, { ...edge, operation: 'invalid' },
    [...Object.entries(edge), ['operation', 'add'], ['operation', 'remove']]]) {
    await post(member, dependencies, b, fields, 400);
    check((await owner(ganttPath)).body === withoutEdge);
  }
  await post(member, dependencies, b, { ...edge, operation: 'add' });
  await post(member, dependencies, b, { operation: 'add', predecessor: successor, successor: predecessor }, 400);
  await post(member, dependencies, b, { operation: 'add', predecessor, successor: siblingIssue.split('/').at(-1) }, 404);
  const gantt = (await owner(ganttPath)).body;
  check(gantt.includes('Planning milestone ' + suffix) && gantt.includes('→'));
  await post(member, dependencies, b, [...Object.entries(edge), ['operation', 'remove'], ['operation', 'remove']], 400);
  check((await owner(ganttPath)).body === gantt);
  await post(member, dependencies, b, { ...edge, operation: 'remove' });
  check((await owner(ganttPath)).body === withoutEdge);
  await post(member, dependencies, b, { ...edge, operation: 'add' });

  stage = 'live progress and overdue attention';
  await post(owner, secondIssue + '/schedule', a, { start: '2000-01-01', finish: '2000-01-02' });
  const attentionOverview = (await owner(overview)).body;
  check(hasLink(attentionOverview, secondIssue) && attentionOverview.includes('Overdue · 2000-01-02'));
  await post(owner, secondIssue, a, { status: 'done' });
  const completionOverview = (await owner(overview)).body;
  check(completionOverview.includes('<dt>Done</dt><dd>1</dd>') && completionOverview.includes('33% complete') &&
    !hasLink(completionOverview, secondIssue));
  await post(owner, secondIssue, a, { status: 'open' });
  await post(owner, secondIssue + '/schedule', a, { start: '', finish: '' });

  stage = 'viewer demotion with existing session and direct write denial';
  await post(owner, project + '/members', a, { user: b.id, role: 'viewer' });
  check((await member('/')).body.includes('<strong>Viewer</strong>'));
  const viewerProfile = (await member('/profile')).body;
  check(viewerProfile.includes('<strong>Viewer</strong>') && !viewerProfile.includes('<strong>Editor</strong>') &&
    hasLink(viewerProfile, overview) && hasLink(viewerProfile, issue));
  for (const fields of [{ user: b.id }, { user: b.id, role: 'owner' }, { user: b.id, role: '' },
    [['user', b.id], ['role', 'editor'], ['role', 'viewer']]]) {
    await post(owner, project + '/members', a, fields, 400);
    const stillViewer = (await member(project)).body;
    check(stillViewer.includes('<strong>Viewer</strong>') && hasLink(stillViewer, issue));
    await post(member, issue, b, { status: 'done' }, 404);
  }
  for (const view of [project, issue, filter, project + '/board', project + '/gantt',
    project + '/epics', project + '/sprints', project + '/members', overview]) {
    const viewer = (await member(view)).body;
    check(viewer.includes('<strong>Viewer</strong>') && !hasWorkForm(viewer));
  }
  const viewerOverview = (await member(overview)).body;
  check(viewerOverview.includes(escapedBrief) && viewerOverview.includes(escapedLabel) &&
    viewerOverview.includes('Planning milestone ' + suffix) && viewerOverview.includes('Unassigned') &&
    /<dt>In progress<\/dt><dd>1<\/dd>/.test(viewerOverview));
  const viewerAccess = (await member(project + '/members')).body;
  check(!viewerAccess.includes(a.id) && !viewerAccess.includes(escapedLabel));
  for (const [path, fields] of [
    [overview, { brief: 'Viewer write' }],
    [overview + '/' + b.id, { label: 'Viewer write' }],
    [issue, { status: 'done' }],
    [issue + '/move', { status: 'done' }],
    [issue + '/rank', { direction: 'top' }],
    [issue + '/schedule', { start: '2028-03-01', finish: '2028-03-02' }],
    [issue + '/details', { title: 'Denied detail', epic: '', sprint: '', assignee: '' }],
    [issue + '/comments', { comment: 'Denied comment' }],
    [issue + '/subtasks', { title: 'Denied subtask' }],
    [project + '/issues', { title: 'Denied creation' }],
    [project + '/filters', { name: 'Denied filter', status: 'open' }],
    [project + '/epics', { name: 'Denied epic' }],
    [project + '/sprints', { name: 'Denied sprint', start: '2028-02-29', finish: '2028-03-02' }],
    [project + '/milestones', { name: 'Denied milestone', date: '2028-02-29' }],
    [dependencies, { ...edge, operation: 'remove' }],
    [project + '/members', { user: b.id, role: 'editor' }],
  ]) await post(member, path, b, fields, 404);
  check(hasLink((await member(search)).body, issue));
  await requireHidden(member, b, unshared, search);
  check((await owner(issue)).body.includes('<strong>in-progress</strong>'));
  check((await owner(project + '/gantt')).body.includes('2028-02-29 to 2028-03-02'));
  await post(owner, issue, a, { status: 'open' });
  await post(owner, secondIssue + '/move', a, { status: 'in-progress' });

  stage = 'revocation with existing session';
  await post(owner, project + '/members/' + b.id + '/remove', a);
  const revokedProfile = (await member('/profile')).body;
  check(!hasLink(revokedProfile, overview) && !hasLink(revokedProfile, issue) &&
    !revokedProfile.includes('Owner project ' + suffix) && hasLink(revokedProfile, other + '/overview'));
  await requireHidden(member, b, shared, search);
  check((await owner(issue)).body.includes('<strong>open</strong>'));
  const revokedOverview = (await owner(overview)).body;
  check(!revokedOverview.includes(b.id) && revokedOverview.includes(escapedBrief));
  check(hasLink((await owner(filter)).body, issue));

  if (restart) {
    stage = 'throwaway stack stop and start';
    compose('stop');
    startStack();
    stage = 'post-restart discovery and app readiness';
    await waitForStack();

    stage = 'post-restart sessions and project isolation';
    for (const [jar, identity] of [[owner, a], [member, b]]) {
      const home = (await jar('/')).body;
      check(field(home, /id="app-id">([a-f0-9-]{36})</) === identity.id);
    }
    await member(other);
    check((await owner(overview)).body.includes(escapedBrief));
    const persistedBacklog = (await owner(project)).body;
    check(hasLink(persistedBacklog, issue) && hasLink(persistedBacklog, secondIssue));
    check(persistedBacklog.indexOf(secondIssue) < persistedBacklog.indexOf(issue));
    check((await owner(project + '/gantt')).body.includes('2028-02-29 to 2028-03-02'));
    const persistedBoard = (await owner(project + '/board')).body;
    check(hasLink(persistedBoard, issue) && hasLink(persistedBoard, secondIssue));
    check(persistedBoard.includes('In progress <span class="count">(1)</span>'));
    check((await owner(secondIssue)).body.includes('<strong>in-progress</strong>'));
    check((await owner(issue)).body.includes('<strong>open</strong>'));
    check(hasLink((await owner(filter)).body, issue));
    check(hasLink((await owner(search)).body, issue));
    await requireHidden(member, b, shared, search);
    await requireHidden(member, b, unshared, search);
  }

  stage = 'local sign-out';
  await switchLanguage(member, '/profile', 'zh-CN');
  await post(member, '/logout', { csrf: csrf((await member('/profile')).body) });
  await member('/profile', { expected: 401, noStore: true });
  for (const html of [(await member(other, { expected: 401 })).body, (await member('/')).body,
    (await member('/account-admin')).body]) {
    check(!/href="\/profile"|Welcome,|欢迎，/.test(html));
  }

  stage = 'account switch in the signed-out member browser';
  check((await member('/')).body.includes('使用 Keycloak 登录'));
  const switchedOwner = await login(member, ownerUser, { switchAccount: true, language: 'zh-CN' });
  check(switchedOwner.id === a.id && switchedOwner.id !== b.id);
  const switchedProfile = (await member('/profile')).body;
  check(switchedProfile.includes(a.id) && switchedProfile.includes(ownerUser.username) &&
    !switchedProfile.includes(b.id) && !switchedProfile.includes(memberUser.username));
  const switchedHome = (await member('/')).body;
  check(hasLink(switchedHome, sibling + '/overview') &&
    !hasLink(switchedHome, other + '/overview') && !hasLink(switchedHome, other));
  check((await member(sibling)).body.includes('<strong>Owner</strong>'));
  await member(sibling + '/members');
  await member(other, { expected: 404 });

  stage = 'stable member identity on sign-in';
  const newMemberBrowser = browser();
  const signedInAgain = await login(newMemberBrowser, memberUser);
  check(signedInAgain.id === b.id);
  await newMemberBrowser(other);
  await requireHidden(newMemberBrowser, signedInAgain, shared, search);
} catch {
  console.error('Acceptance failed during ' + stage + '.');
  process.exitCode = 1;
} finally {
  if (usersCreated.length) {
    try {
      await authenticateAdmin();
    } catch {
      adminToken = undefined;
    }
  }
  for (const id of usersCreated) {
    try {
      check(adminToken);
      const result = await admin('/' + id, 'DELETE');
      check(result.status === 204);
    } catch {
      console.error('Synthetic user cleanup failed. Discard the throwaway stack.');
      process.exitCode = 1;
    }
  }
  if (runtime) {
    try {
      compose('down', '--volumes');
    } catch {
      console.error('Check throwaway project workroom-acceptance-' + suffix + ' for leftover resources.');
      process.exitCode = 1;
    } finally {
      await rm(runtime, { recursive: true, force: true });
    }
  }
}
if (!process.exitCode) console.log(restart ? 'Acceptance passed with stack restart.' : 'Acceptance passed.');
