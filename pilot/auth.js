import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
// Keep deployment validation usable before application dependencies are installed.
export function companySettings(origin, realmIssuer) {
  function httpsURL(value, variable) {
    let url;
    try {
      url = new URL(value);
    } catch {
      throw new Error(variable + ' must be a canonical HTTPS URL');
    }
    const dnsName = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
    if (url.protocol !== 'https:' || !dnsName.test(url.hostname) || /^\d/.test(url.hostname.split('.').at(-1)) ||
        url.hostname.endsWith('.localhost') || url.port === '0' ||
        url.username || url.password || url.search || url.hash) {
      throw new Error(variable + ' must use HTTPS and a DNS hostname');
    }
    return url;
  }

  const app = httpsURL(origin, 'COMPANY_APP_ORIGIN');
  const idp = httpsURL(realmIssuer, 'COMPANY_ISSUER');
  const realm = /^\/realms\/([a-z0-9][a-z0-9-]{0,62})$/.exec(idp.pathname)?.[1];
  if (origin !== app.origin || realmIssuer !== idp.origin + idp.pathname || !realm || realm === 'master' ||
      app.hostname === idp.hostname) {
    throw new Error('Company URLs require distinct hostnames, an exact app origin and a non-master realm issuer');
  }
  return { appOrigin: app.origin, issuer: realmIssuer, idpOrigin: idp.origin, realm };
}

const mode = process.env.WORKROOM_MODE ?? 'pilot';
if (mode !== 'pilot' && mode !== 'company') throw new Error('Invalid WORKROOM_MODE');
export const companyMode = mode === 'company';
const settings = companyMode
  ? companySettings(process.env.COMPANY_APP_ORIGIN, process.env.COMPANY_ISSUER)
  : { appOrigin: 'http://localhost:4327', issuer: 'http://127.0.0.1:8187/realms/pilot',
      idpOrigin: 'http://127.0.0.1:8187', realm: 'pilot' };
export const { appOrigin, issuer, idpOrigin, realm } = settings;
export const callback = appOrigin + '/callback';
const clientId = 'pilot-app';
const protocol = issuer + '/protocol/openid-connect';
const endpoints = {
  authorization_endpoint: protocol + '/auth',
  token_endpoint: protocol + '/token',
  jwks_uri: protocol + '/certs',
};
const networkURLs = new Set([
  issuer + '/.well-known/openid-configuration', endpoints.token_endpoint, endpoints.jwks_uri,
]);

export const randomToken = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export const csrfToken = session => digest('pilot-csrf:' + session);

export function cookieToken(header, name) {
  const matches = (header ?? '').split(';').map(value => value.trim())
    .filter(value => value.startsWith(name + '='));
  const token = matches[0]?.slice(name.length + 1);
  return matches.length === 1 && /^[\w-]{43}$/.test(token) ? token : null;
}

export function browserCookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${companyMode ? '; Secure' : ''}`;
}

export function validOrigin(origin) {
  return origin === appOrigin;
}

export function validCsrf(session, submitted) {
  return Boolean(session && typeof submitted === 'string' && /^[a-f0-9]{64}$/.test(submitted) &&
    timingSafeEqual(Buffer.from(csrfToken(session)), Buffer.from(submitted)));
}

export function identityClaims(claims) {
  if (claims?.iss !== issuer || typeof claims.sub !== 'string' || !claims.sub ||
      claims.sub.length > 255 || claims.sub.includes('\0')) throw new Error('Invalid identity');
  return [claims.iss, claims.sub];
}

export function profileClaims(claims) {
  const display = value => {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    return text && text.length <= 120 && !/[\u0000-\u001f\u007f-\u009f]/.test(text) ? text : null;
  };
  return {
    given_name: display(claims?.given_name),
    name: display(claims?.name),
    preferred_username: display(claims?.preferred_username),
  };
}

export async function validateRealm() {
  const realm = JSON.parse(await readFile(new URL('./pilot-realm.json', import.meta.url), 'utf8'));
  const [client] = realm.clients;
  if (realm.realm !== 'pilot' || realm.enabled !== true || realm.sslRequired !== 'none' ||
      realm.registrationAllowed !== false || 'users' in realm || realm.clients.length !== 1 ||
      client.clientId !== clientId || client.enabled !== true || client.protocol !== 'openid-connect' ||
      client.publicClient !== true || 'secret' in client || client.standardFlowEnabled !== true ||
      client.implicitFlowEnabled !== false || client.directAccessGrantsEnabled !== false ||
      client.serviceAccountsEnabled !== false || client.redirectUris.length !== 1 ||
      client.redirectUris[0] !== callback || client.webOrigins.length !== 1 ||
      client.webOrigins[0] !== appOrigin || client.attributes['pkce.code.challenge.method'] !== 'S256' ||
      client.attributes['id.token.signed.response.alg'] !== 'RS256') throw new Error('Invalid realm');
}

export async function restrictedFetch(url, options, transport = fetch) {
  if (companyMode && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('Company OIDC requires TLS verification');
  }
  if (!networkURLs.has(String(url))) throw new Error('Unexpected OIDC endpoint');
  return transport(url, { ...options, redirect: 'error' });
}

let configuration;
function config(oidc) {
  configuration ??= oidc.discovery(new URL(issuer), clientId,
    { id_token_signed_response_alg: 'RS256' }, oidc.None(), {
      execute: companyMode ? [oidc.enableNonRepudiationChecks]
        : [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks],
      [oidc.customFetch]: restrictedFetch,
      timeout: 8,
    }).then(value => {
    const metadata = value.serverMetadata();
    if (metadata.issuer !== issuer ||
        Object.entries(endpoints).some(([key, url]) => metadata[key] !== url) ||
        !metadata.supportsPKCE()) throw new Error('Unexpected OIDC metadata');
    return value;
  }).catch(error => {
    configuration = undefined;
    throw error;
  });
  return configuration;
}

export async function beginLogin() {
  const oidc = await import('openid-client');
  const verifier = oidc.randomPKCECodeVerifier();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const url = oidc.buildAuthorizationUrl(await config(oidc), {
    redirect_uri: callback,
    scope: 'openid profile',
    prompt: 'login',
    response_type: 'code',
    code_challenge_method: 'S256',
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    state,
    nonce,
  });
  return { verifier, state, nonce, url };
}

export async function finishLogin(url, attempt) {
  const oidc = await import('openid-client');
  const tokens = await oidc.authorizationCodeGrant(await config(oidc), url, {
    expectedState: attempt.state,
    expectedNonce: attempt.nonce,
    pkceCodeVerifier: attempt.verifier,
  });
  const claims = tokens.claims();
  return { identity: identityClaims(claims), display: profileClaims(claims) };
}
