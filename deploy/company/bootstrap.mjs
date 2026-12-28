import { randomBytes, X509Certificate } from 'node:crypto';
import { chmod, lstat, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { companySettings } from '../../pilot/auth.js';

function upstreamPort(value) {
  if (!/^[1-9][0-9]{3,4}$/.test(value ?? '') || Number(value) < 1024 || Number(value) > 65535) {
    throw new Error('Use loopback upstream ports between 1024 and 65535');
  }
  return value;
}

async function bootstrap() {
  const [target, origin, issuer, appPortInput, idpPortInput, caFile, ...extra] = process.argv.slice(2);
  if (!target || !isAbsolute(target) || extra.length) {
    throw new Error('Usage: node bootstrap.mjs /absolute/new-runtime APP_ORIGIN ISSUER APP_PORT IDP_PORT [CA_PEM]');
  }
  const settings = companySettings(origin, issuer);
  const appPort = upstreamPort(appPortInput);
  const idpPort = upstreamPort(idpPortInput);
  if (appPort === idpPort) throw new Error('Upstream ports must differ');

  const parent = await realpath(dirname(target));
  const runtime = join(parent, basename(target));
  const checkout = await realpath(new URL('../..', import.meta.url));
  if (runtime === checkout || runtime.startsWith(checkout + '/') || !/^\/[a-zA-Z0-9._/-]+$/.test(runtime)) {
    throw new Error('Use an absolute runtime path outside the checkout with no spaces or special characters');
  }
  const existing = await lstat(runtime).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) throw new Error('Runtime directory already exists');
  const ca = caFile && await readFile(caFile, 'utf8');
  if (caFile) {
    const certificates = ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
    if (!certificates.length || ca.replaceAll(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g, '').trim() ||
        certificates.some(cert => !new X509Certificate(cert).ca)) {
      throw new Error('CA bundle must contain only PEM CA certificates');
    }
  }

  const template = JSON.parse(await readFile(new URL('../../pilot/pilot-realm.json', import.meta.url), 'utf8'));
  if ('users' in template || template.clients?.length !== 1 ||
      template.clients[0].clientId !== 'pilot-app' || !template.clients[0].publicClient ||
      template.clients[0].serviceAccountsEnabled || template.registrationAllowed !== false) {
    throw new Error('Invalid company realm template');
  }
  template.realm = settings.realm;
  template.sslRequired = 'all';
  template.clients[0].redirectUris = [origin + '/callback'];
  template.clients[0].webOrigins = [origin];

  const password = () => randomBytes(32).toString('hex');
  const appPassword = password();
  const keycloakPassword = password();
  const project = 'workroom-' + randomBytes(12).toString('hex');
  const stage = await mkdtemp(join(parent, '.workroom-'));
  async function save(file, contents, mode = 0o600) {
    const path = join(stage, file);
    await writeFile(path, contents, { mode: 0o600, flag: 'wx' });
    await chmod(path, mode);
  }
  try {
    await save('db.env', [
      'POSTGRES_PASSWORD=' + password(),
      'PILOT_APP_PASSWORD=' + appPassword,
      'PILOT_KEYCLOAK_PASSWORD=' + keycloakPassword, '',
    ].join('\n'));
    await save('idp.env', [
      'KC_HOSTNAME=' + settings.idpOrigin,
      'KC_DB_PASSWORD=' + keycloakPassword,
    ].join('\n') + '\n');
    await save('admin.env', [
      'KC_BOOTSTRAP_ADMIN_USERNAME=workroom-bootstrap',
      'KC_BOOTSTRAP_ADMIN_PASSWORD=' + password(), '',
    ].join('\n'));
    await save('app.env', [
      'PGPASSWORD=' + appPassword,
      'COMPANY_APP_ORIGIN=' + origin,
      'COMPANY_ISSUER=' + issuer, '',
    ].join('\n'));
    await save('compose.env', [
      'COMPANY_PROJECT=' + project,
      'COMPANY_RUNTIME_DIR=' + runtime,
      'COMPANY_REALM=' + settings.realm,
      'COMPANY_APP_PORT=' + appPort,
      'COMPANY_IDP_PORT=' + idpPort, '',
    ].join('\n'));
    // Public config lives under a private directory. Non-root containers read these bind mounts.
    await save(settings.realm + '-realm.json', JSON.stringify(template, null, 2) + '\n', 0o644);
    if (caFile) await save('company-ca.pem', ca, 0o644);
    await rename(stage, runtime);
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
  console.log('Created company runtime directory ' + runtime);
}

bootstrap().catch(error => {
  // Do not print exception data from user-supplied certificate files.
  console.error(error.code ? 'Company bootstrap failed (' + error.code + ')' : error.message);
  process.exitCode = 1;
});
