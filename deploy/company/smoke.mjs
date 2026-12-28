import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { companySettings } from '../../pilot/auth.js';

const [origin, issuer, upstreamPort] = process.argv.slice(2);
const { idpOrigin } = companySettings(origin, issuer);
assert.notEqual(process.env.NODE_TLS_REJECT_UNAUTHORIZED, '0');
assert.ok(/^[1-9][0-9]{3,4}$/.test(upstreamPort ?? '') &&
  Number(upstreamPort) >= 1024 && Number(upstreamPort) <= 65535, 'Supply the app loopback upstream port');
const hostCheck = await new Promise((resolve, reject) => {
  const req = httpRequest({
    hostname: '127.0.0.1', port: Number(upstreamPort), path: '/',
    headers: { Host: 'wrong.invalid', 'X-Forwarded-Host': new URL(origin).host },
    signal: AbortSignal.timeout(10_000),
  }, response => {
    response.resume();
    resolve(response.statusCode);
  });
  req.on('error', reject);
  req.end();
});
assert.equal(hostCheck, 400, 'Workroom rejects an unexpected Host despite a matching forwarded host');
const request = (url, options) => fetch(url, {
  ...options, redirect: 'manual', signal: AbortSignal.timeout(10_000),
});

const discovery = await request(issuer + '/.well-known/openid-configuration');
assert.equal(discovery.status, 200, 'HTTPS discovery');
const metadata = await discovery.json();
assert.ok(metadata.issuer === issuer, 'Exact issuer');
for (const [field, path] of Object.entries({
  authorization_endpoint: 'auth', token_endpoint: 'token', jwks_uri: 'certs',
})) {
  assert.ok(metadata[field] === issuer + '/protocol/openid-connect/' + path, field);
}
assert.ok(metadata.code_challenge_methods_supported.includes('S256'), 'PKCE S256');

assert.equal((await request(origin)).status, 200, 'Workroom HTTPS landing');
const adminPage = await request(origin + '/account-admin');
assert.equal(adminPage.status, 200);
const links = await adminPage.text();
assert.ok(links.includes(idpOrigin + '/admin/master/console/'), 'Admin link');
assert.ok(links.includes(issuer + '/account/'), 'Account link');

const login = headers => request(origin + '/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
  body: '',
});
assert.equal((await login({ Origin: 'https://wrong.invalid', 'X-Forwarded-Host': new URL(origin).host }))
  .status, 403, 'Unexpected origin');
assert.equal((await login({})).status, 403, 'Missing origin');
const response = await login({ Origin: origin });
assert.equal(response.status, 303, 'Application can discover Keycloak and persist a login attempt');
const location = new URL(response.headers.get('location'));
assert.ok(location.origin + location.pathname === metadata.authorization_endpoint, 'Login endpoint');
assert.ok(location.searchParams.get('redirect_uri') === origin + '/callback', 'HTTPS callback');
assert.ok(location.searchParams.get('code_challenge_method') === 'S256', 'PKCE challenge');
assert.ok(response.headers.getSetCookie().some(cookie => cookie.startsWith('__Host-workroom_login=') &&
  /; Secure(?:;|$)/.test(cookie) && /; HttpOnly(?:;|$)/.test(cookie)), 'Secure host-only login cookie');
assert.equal((await request(location)).status, 200, 'Keycloak serves the authorization form');
console.log('HTTPS discovery, login initiation, and authorization form passed.');
