import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { companySettings, validateRealm } from '../auth.js';

const origin = 'https://work.example.invalid';
const issuer = 'https://sso.example.invalid/realms/team';
const repo = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, repo), 'utf8');

function node(args, env = {}) {
  // Run with explicit inputs and without inherited application configuration.
  return spawnSync(process.execPath, args, { cwd: repo, env, encoding: 'utf8' });
}

test('company settings accept only canonical HTTPS URLs with distinct DNS hosts', () => {
  assert.deepEqual(companySettings(origin, issuer), {
    appOrigin: origin, issuer, idpOrigin: 'https://sso.example.invalid', realm: 'team',
  });
  for (const invalid of [undefined, origin + '/', origin + '/?', origin + '/#', origin + ':443',
    origin.replace('https:', 'http:'), origin.replace('work', 'Work'),
    origin.replace('work', 'user@work'), 'https://127.0.0.1', 'https://localhost',
    origin + '/app', ' ' + origin, origin.replace('work', '_work')]) {
    assert.throws(() => companySettings(invalid, issuer));
  }
  for (const invalid of [undefined, issuer + '/', issuer + '?x', issuer + '#', issuer.replace('https:', 'http:'),
    issuer.replace('/team', '/master'), issuer.replace('/team', '/te%61m'), issuer.replace('/team', '/a/../team'),
    origin + ':8443/realms/team']) {
    assert.throws(() => companySettings(origin, invalid));
  }
});

test('mode is opt-in and invalid company config fails during startup', async () => {
  await validateRealm();
  const entry = ['--input-type=module', '-e', 'await import("./app/auth.js")'];
  assert.equal(node(entry).status, 0);
  assert.equal(node(entry, { WORKROOM_MODE: 'company' }).status, 1);
  assert.equal(node(entry, { WORKROOM_MODE: 'mistyped' }).status, 1);
});

test('company uses secure cookies and an exact redirect-free HTTPS fetch allowlist', () => {
  const result = node(['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { appOrigin, issuer, callback, browserCookie, identityClaims, restrictedFetch, validOrigin } from './app/auth.js';
    import { languageCookie } from "./app/i18n.js";
    assert.equal(languageCookie("zh-CN"), "__Host-workroom_language=zh-CN; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000; Secure");
    assert.equal(callback, appOrigin + '/callback');
    assert.equal(validOrigin(appOrigin), true);
    assert.equal(validOrigin(appOrigin + '/'), false);
    assert.throws(() => identityClaims({ iss: 'http://127.0.0.1:8187/realms/pilot', sub: 'one' }));
    for (const age of [0, 300, 28800]) assert.match(browserCookie('session', '', age), /; Secure$/);
    let calls = 0;
    const transport = (url, options) => {
      assert.equal(url.protocol, 'https:');
      assert.equal(options.redirect, 'error');
      calls++;
    };
    const discovery = issuer + '/.well-known/openid-configuration';
    const protocol = issuer + '/protocol/openid-connect';
    for (const target of [discovery, protocol + '/token', protocol + '/certs']) {
      await restrictedFetch(new URL(target), { redirect: 'follow' }, transport);
    }
    for (const target of [discovery.replace('https:', 'http:'), discovery + '?x', discovery + '#x',
      discovery.replace('/team/', '/master/'), protocol + '/auth', discovery.replace('sso.', 'other.')]) {
      await assert.rejects(restrictedFetch(new URL(target), {}, transport));
    }
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    await assert.rejects(restrictedFetch(new URL(discovery), {}, transport));
    assert.equal(calls, 3);
  `], { WORKROOM_MODE: 'company', COMPANY_APP_ORIGIN: origin, COMPANY_ISSUER: issuer });
  assert.equal(result.status, 0, result.stderr);
});

test('bootstrap creates a private runtime and a user-free realm with exact callbacks', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'workroom-company-test-'));
  try {
    const runtime = join(parent, 'runtime');
    const args = ['deploy/company/bootstrap.mjs', runtime, origin, issuer, '14327', '18187'];
    const result = node(args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await stat(runtime)).mode & 0o777, 0o700);
    for (const file of ['db.env', 'idp.env', 'admin.env', 'app.env', 'compose.env']) {
      assert.equal((await stat(join(runtime, file))).mode & 0o777, 0o600);
    }
    // Only inspect the generated realm and non-secret project settings.
    const realm = JSON.parse(await readFile(join(runtime, 'team-realm.json'), 'utf8'));
    assert.equal(realm.realm, 'team');
    assert.equal(realm.sslRequired, 'all');
    assert.equal(realm.registrationAllowed, false);
    assert.equal('users' in realm, false);
    assert.equal(realm.clients.length, 1);
    const [client] = realm.clients;
    assert.deepEqual(client.redirectUris, [origin + '/callback']);
    assert.deepEqual(client.webOrigins, [origin]);
    assert.equal(client.publicClient, true);
    assert.equal(client.serviceAccountsEnabled, false);
    assert.equal(client.attributes['pkce.code.challenge.method'], 'S256');
    assert.equal(node(args).status, 1);
    const next = join(parent, 'another');
    assert.equal(node([...args.slice(0, 1), next, ...args.slice(2)]).status, 0);
    const project = async dir => (await readFile(join(dir, 'compose.env'), 'utf8')).split('\n')[0];
    assert.match(await project(runtime), /^COMPANY_PROJECT=workroom-[a-f0-9]{24}$/);
    assert.notEqual(await project(runtime), await project(next));
    assert.equal(node([args[0], join(parent, 'invalid'), origin, issuer, '14327', '14327']).status, 1);
    await assert.rejects(stat(join(parent, 'invalid')), { code: 'ENOENT' });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('company build and Compose templates keep runtimes out of images and DB off host ports', async () => {
  const dockerfile = await read('app/Dockerfile');
  const dockerignore = await read('app/.dockerignore');
  const compose = await read('deploy/company/compose.yaml');
  assert.match(dockerfile, /^FROM [^\s]+@sha256:[a-f0-9]{64}$/m);
  assert.match(dockerfile, /RUN npm ci --omit=dev --ignore-scripts/);
  assert.match(dockerfile, /^USER node$/m);
  const copies = [...dockerfile.matchAll(/^COPY (.+) \.\/$/gm)].flatMap(match => match[1].split(' '));
  assert.deepEqual(dockerignore.trim().split('\n'), ['**', ...copies.map(file => '!' + file)]);
  for (const file of copies) await stat(new URL('app/' + file, repo));

  const imageLines = compose.match(/^    image: .+$/gm);
  assert.equal(imageLines.length, 2);
  for (const line of imageLines) assert.match(line, /@sha256:[a-f0-9]{64}$/);
  const db = compose.split('  idp:\n')[0];
  assert.doesNotMatch(db, /ports:|network_mode:/);
  assert.match(compose, /command: \[start, --import-realm\]/);
  assert.match(compose, /WORKROOM_MODE: company/);
  assert.match(compose, /app-db:\n    internal: true\n  idp-db:\n    internal: true/);
  assert.match(compose, /volumes:\n  db-data:\s*$/);
  assert.equal((compose.match(/^      - "127\.0\.0\.1:/gm) ?? []).length, 2);
  assert.doesNotMatch(compose, /admin\.env/);
  assert.match(await read('deploy/company/compose.bootstrap.yaml'), /admin\.env/);
  assert.match(await read('deploy/company/compose.ca.yaml'), /NODE_EXTRA_CA_CERTS/);
});

test('throwaway acceptance mounts only existing app inputs and keeps the database private', async () => {
  const fixture = await read('app/test/compose.acceptance.yaml');
  assert.equal((fixture.match(/\$\{ACCEPTANCE_DIR:\?[^}]+\}/g) ?? []).length, 3);
  assert.doesNotMatch(fixture, /\.runtime|external:|container_name:/);
  assert.doesNotMatch(fixture.split('  idp:\n')[0], /ports:/);
  assert.match(fixture, /database:\n    internal: true/);
  assert.deepEqual(fixture.match(/127\.0\.0\.1:\d+:\d+/g), ['127.0.0.1:8187:8187', '127.0.0.1:4327:4327']);
  const sources = [...fixture.matchAll(/^      - \.\.\/([^:]+):.+:ro$/gm)].map(match => match[1]);
  for (const name of ['init-db.sh', 'schema.sql', 'ops/init-workroom.sh', 'workroom-upgrade.sql',
    'pilot-realm.json', 'themes/workroom', 'server.js']) assert.ok(sources.includes(name), name);
  for (const name of sources) await stat(new URL('../' + name, import.meta.url));
});
