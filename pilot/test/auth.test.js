import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appOrigin, browserCookie, cookieToken, csrfToken, digest, identityClaims, issuer, randomToken,
  restrictedFetch, validCsrf, validOrigin, validateRealm,
} from '../auth.js';
import { projectRole, requireRole } from '../store.js';
import { escape } from '../ui.js';

test('realm permits only fixed redirect and PKCE code login', validateRealm);

test('HTTP OIDC transport allows only exact bundled endpoints and disables redirects', async () => {
  const discovery = issuer + '/.well-known/openid-configuration';
  let calls = 0;
  const transport = (url, options) => {
    calls++;
    assert.equal(String(url), discovery);
    assert.equal(options.redirect, 'error');
  };
  await restrictedFetch(new URL(discovery), { redirect: 'follow' }, transport);
  for (const target of [discovery + '?extra', discovery.replace('127.0.0.1', 'localhost'),
    discovery.replace('/pilot/', '/master/'), issuer + '/protocol/openid-connect/auth']) {
    await assert.rejects(restrictedFetch(target, {}, transport));
  }
  assert.equal(calls, 1);
});

test('identity requires validated issuer and subject and ignores profile resemblance', () => {
  const profile = { email: 'same@example.invalid', name: 'Same Name' };
  assert.notDeepEqual(identityClaims({ ...profile, iss: issuer, sub: 'one' }),
    identityClaims({ ...profile, iss: issuer, sub: 'two' }));
  assert.deepEqual(identityClaims({ iss: issuer, sub: 'one', name: 'Renamed' }), [issuer, 'one']);
  for (const claims of [undefined, profile, { iss: issuer, sub: '' }, { iss: 'other', sub: 'one' },
    { iss: issuer, sub: 'one\0two' }]) assert.throws(() => identityClaims(claims));
});

test('request origin and session-bound CSRF fail closed', () => {
  const token = randomToken();
  assert.notEqual(token, digest(token));
  assert.equal(validCsrf(token, csrfToken(token)), true);
  assert.equal(validCsrf(randomToken(), csrfToken(token)), false);
  for (const supplied of [null, '', 'wrong', undefined]) assert.equal(validCsrf(token, supplied), false);
  assert.equal(validOrigin(appOrigin), true);
  for (const origin of [undefined, 'null', 'http://127.0.0.1:8187', appOrigin + '.invalid']) {
    assert.equal(validOrigin(origin), false);
  }
});

test('cookies reject ambiguous or invalid identifiers', () => {
  const token = randomToken();
  assert.equal(cookieToken('other=1; session=' + token, 'session'), token);
  assert.equal(cookieToken('session=' + token + '; session=' + token, 'session'), null);
  assert.equal(cookieToken('session=bad', 'session'), null);
  assert.match(browserCookie('session', token, 300), /; HttpOnly; SameSite=Lax; Max-Age=300$/);
});

test('unknown actors, resources and roles deny access by default', () => {
  const project = { owner_id: 'owner' };
  for (const role of [projectRole(null, project, true), projectRole('user', null, true),
    projectRole('user', project, false), projectRole('user', project, 'unknown'), 'unknown']) {
    assert.throws(() => requireRole(role, ['owner', 'editor']), { status: 404 });
  }
  assert.throws(() => requireRole(projectRole('user', project, 'editor'), ['owner']), { status: 404 });
  requireRole(projectRole('user', project, 'editor'), ['owner', 'editor']);
  requireRole(projectRole('owner', project, false), ['owner']);
});

test('SSR escapes stored and reflected text', () => {
  assert.equal(escape('<script>&"\''), '&lt;script&gt;&amp;&quot;&#39;');
});
