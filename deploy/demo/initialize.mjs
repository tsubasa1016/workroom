import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const profiles = [
  ['e2120000-0000-4000-8000-000000000001', 'paper-owner', 'Rowan', 'Folio'],
  ['e2120000-0000-4000-8000-000000000002', 'paper-editor', 'Quinn', 'Ream'],
  ['e2120000-0000-4000-8000-000000000003', 'paper-viewer', 'Avery', 'Quill'],
];
const secret = () => randomBytes(32).toString('hex');

export function makeInstallation(baseRealm) {
  if (baseRealm.realm !== 'pilot' || 'users' in baseRealm) throw new Error('Expected the stock pilot realm');
  const project = 'workroom-demo-' + randomBytes(16).toString('hex');
  const postgres = secret();
  const keycloak = secret();
  const app = secret();
  const accounts = profiles.map(([id, username, firstName, lastName]) => ({
    id, username, firstName, lastName, password: secret(),
  }));
  const realm = {
    ...baseRealm,
    users: accounts.map(({ password, ...account }) => ({
      ...account, email: account.username + '@paper-trail.invalid', enabled: true,
      credentials: [{ type: 'password', value: password, temporary: false }],
    })),
  };
  return { project, postgres, keycloak, app, accounts, realm };
}

async function docker(args, operation) {
  // Pin the daemon and discard inherited Compose, Docker-context, and runtime overrides.
  try {
    const { stdout } = await execute('docker', ['--host', 'unix:///var/run/docker.sock', ...args], {
      env: { PATH: process.env.PATH },
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout.trim();
  } catch {
    throw new Error(operation + ' failed. Docker output was suppressed.');
  }
}

export function assertDockerEngineVersion(version) {
  const parsed = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(version);
  if (!parsed || parsed[0] !== version || parsed[4]?.split('.').some(part => /^0[0-9]+$/.test(part))) {
    throw new Error('Could not verify the Docker Engine server version. Docker Engine 28.0.0 or later is required.');
  }
  const [, major, minor, patch, prerelease] = parsed;
  if (BigInt(major) < 28n || (major === '28' && minor === '0' && patch === '0' && prerelease)) {
    throw new Error('Docker Engine 28.0.0 or later is required for the demo loopback port bindings.');
  }
}

async function assertFresh(project) {
  if (!/^workroom-demo-[a-f0-9]{32}$/.test(project)) throw new Error('Invalid dedicated demo project');
  const label = 'label=com.docker.compose.project=' + project;
  for (const [resource, list] of [
    ['containers', ['container', 'ls', '--all']],
    ['volumes', ['volume', 'ls']],
    ['networks', ['network', 'ls']],
  ]) {
    if (await docker([...list, '--filter', label, '--quiet'], 'Check demo ' + resource)) {
      throw new Error('Refusing to use an existing Compose project');
    }
    const field = resource === 'containers' ? '{{.Names}}' : '{{.Name}}';
    const names = (await docker([...list, '--format', field], 'Check demo resource names')).split('\n');
    if (names.some(name => name === project || name.startsWith(project + '-') || name.startsWith(project + '_'))) {
      throw new Error('Refusing to use an existing Docker resource');
    }
  }
}

async function assertPortAvailable(port) {
  await new Promise((accept, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error(`127.0.0.1:${port} is unavailable. Leave any existing pilot running.`)));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => server.close(accept));
  });
}

async function initialize(destination) {
  const requested = resolve(destination);
  const runtime = join(realpathSync(dirname(requested)), basename(requested));
  if (!/^\/[a-zA-Z0-9_./-]+$/.test(runtime)) throw new Error('Choose a private runtime path without spaces or special characters');

  const engineVersion = await docker(['version', '--format', '{{.Server.Version}}'], 'Check Docker Engine server version');
  assertDockerEngineVersion(engineVersion);

  const baseRealm = JSON.parse(readFileSync(join(here, '../../pilot/pilot-realm.json'), 'utf8'));
  const install = makeInstallation(baseRealm);
  const { project } = install;
  await assertFresh(project);
  await assertPortAvailable(8187);
  await assertPortAvailable(4327);

  mkdirSync(runtime, { mode: 0o700 });
  const privateFile = (name, value) => writeFileSync(join(runtime, name), value, { mode: 0o600, flag: 'wx' });
  privateFile('compose.env', `DEMO_PROJECT=${project}\nDEMO_RUNTIME=${runtime}\n`);
  privateFile('db.env', `POSTGRES_PASSWORD=${install.postgres}\nPILOT_APP_PASSWORD=${install.app}\nPILOT_KEYCLOAK_PASSWORD=${install.keycloak}\n`);
  privateFile('app.env', `PGPASSWORD=${install.app}\n`);
  privateFile('idp.env', `KC_DB_PASSWORD=${install.keycloak}\nDEMO_REALM_JSON=${JSON.stringify(install.realm)}\n`);
  privateFile('accounts.json', JSON.stringify(install.accounts.map(({ username, password }) =>
    ({ username, password })), null, 2) + '\n');

  // Recheck immediately before the only Docker mutation. The random project owns its unique volume.
  await assertFresh(project);
  console.log(`Starting dedicated project ${project} with volume ${project}_db-data.`);
  await docker(['compose', '--project-name', project, '--env-file', join(runtime, 'compose.env'),
    '--file', join(here, 'compose.yaml'), 'up', '--detach', '--build'], 'Start demo');
  console.log(`Demo submitted at http://localhost:4327. Open ${join(runtime, 'accounts.json')} privately after Keycloak starts.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [optIn, runtime, ...extra] = process.argv.slice(2);
  if (optIn !== '--start-disposable-demo' || !runtime || extra.length) {
    console.error('Usage: node initialize.mjs --start-disposable-demo <new-private-runtime-directory>');
    process.exitCode = 1;
  } else {
    try {
      await initialize(runtime);
    } catch (error) {
      console.error(error.code ? 'Could not prepare the new private runtime directory or files.' : error.message);
      process.exitCode = 1;
    }
  }
}
