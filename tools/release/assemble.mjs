import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const application = [
  'pilot/.dockerignore', 'pilot/Dockerfile', 'pilot/package.json', 'pilot/package-lock.json',
  'pilot/i18n.js', 'pilot/server.js', 'pilot/auth.js', 'pilot/store.js', 'pilot/ui.js', 'pilot/planning.js',
  'pilot/workroom.js', 'pilot/workroom.css', 'pilot/init-db.sh', 'pilot/schema.sql',
  'pilot/ops/init-workroom.sh', 'pilot/workroom-upgrade.sql', 'pilot/pilot-realm.json',
  'pilot/themes/workroom/login/theme.properties',
  'pilot/themes/workroom/login/messages/messages_en.properties',
  'pilot/themes/workroom/login/messages/messages_zh_CN.properties',
  'pilot/themes/workroom/login/resources/css/workroom.css',
];

export const cleanPaths = Object.freeze([...application,
  'deploy/company/README.md', 'deploy/company/README.zh-CN.md',
  'deploy/company/bootstrap.mjs', 'deploy/company/smoke.mjs',
  'deploy/company/compose.yaml', 'deploy/company/compose.bootstrap.yaml',
  'deploy/company/compose.ca.yaml',
]);
export const demoPaths = Object.freeze([...application,
  'deploy/demo/README.md', 'deploy/demo/README.zh-CN.md',
  'deploy/demo/compose.yaml', 'deploy/demo/initialize.mjs',
  'deploy/demo/paper-trail.sql',
]);

export function run(command, args, { input, env = process.env, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stdin.on('error', reject);
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(command + ' failed'));
    });
    child.stdin.end(input);
  });
}

const archiveEnv = { ...process.env, LC_ALL: 'C', TZ: 'UTC', GZIP: '',
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ATTR_NOSYSTEM: '1' };
delete archiveEnv.TAR_OPTIONS;

function git(repo, ...args) {
  return run('git', ['--no-replace-objects', '-C', repo, ...args], { env: archiveEnv });
}

export async function verifyCommit(repo, commit) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit) ||
      (await git(repo, 'rev-parse', '--verify', commit + '^{commit}')).toString().trim() !== commit) {
    throw new Error('Supply the full Git commit ID');
  }
}

export async function archive(repo, commit, paths, prefix) {
  const entries = (await git(repo, 'ls-tree', '-r', '-z', commit, '--', ...paths)).toString()
    .split('\0').filter(Boolean);
  const files = entries.map(entry => /^100(?:644|755) blob [0-9a-f]+\t(.+)$/.exec(entry)?.[1]);
  const missing = paths.filter(path => !files.includes(path));
  if (missing.length || files.length !== paths.length) {
    throw new Error('Archive allowlist requires committed regular files. Missing or invalid: ' + missing.join(', '));
  }

  // Archive the named commit and verify the result against its immutable blobs.
  const tar = await git(repo, '-c', 'tar.umask=0022', 'archive', '--format=tar',
    '--prefix=' + prefix + '/', commit, '--', ...paths);
  // Git attributes can omit or expand files. Require the tar's exact file list and regular entries.
  const rows = (await run('tar', ['--quoting-style=literal', '-tvf', '-'], { input: tar, env: archiveEnv })).toString().trimEnd().split('\n');
  const archived = rows.filter(row => !row.startsWith('d')).map(row => {
    const name = /^-\S*\s+\S+\s+\d+\s+\S+\s+\S+\s+(.+)$/.exec(row)?.[1];
    return name?.startsWith(prefix + '/') ? name.slice(prefix.length + 1) : undefined;
  });
  if (archived.length !== paths.length || paths.some(path => !archived.includes(path))) {
    throw new Error('Archive contents differ from the allowlist');
  }

  // Confirm archive entries contain the unchanged blobs, even with export-subst attributes.
  const filenames = archived.map(path => prefix + '/' + path);
  const contents = await run('tar', ['-xOf', '-', ...filenames], { input: tar, env: archiveEnv });
  const objects = await run('git', ['--no-replace-objects', '-C', repo, 'cat-file', '--batch'],
    { env: archiveEnv, input: archived.map(path => commit + ':' + path).join('\n') + '\n' });
  let offset = 0;
  const blobs = archived.map(() => {
    const lineEnd = objects.indexOf(10, offset);
    const size = Number(objects.subarray(offset, lineEnd).toString().split(' ')[2]);
    if (lineEnd < 0 || !Number.isSafeInteger(size)) throw new Error('Invalid Git blob response');
    const blob = objects.subarray(lineEnd + 1, lineEnd + 1 + size);
    offset = lineEnd + 2 + size;
    return blob;
  });
  if (!contents.equals(Buffer.concat(blobs))) throw new Error('Archive differs from committed blobs');
  return run('gzip', ['-n', '-9'], { input: tar, env: archiveEnv });
}

export async function assemble(repo, commit, destination) {
  await verifyCommit(repo, commit);
  const prefix = 'workroom-' + commit;
  const clean = await archive(repo, commit, cleanPaths, prefix + '-clean');
  const demo = await archive(repo, commit, demoPaths, prefix + '-demo');
  mkdirSync(destination, { mode: 0o700 });
  const sums = [];
  for (const [variant, data] of [['clean', clean], ['demo', demo]]) {
    const name = `${prefix}-${variant}.tar.gz`;
    writeFileSync(join(destination, name), data, { flag: 'wx' });
    sums.push(createHash('sha256').update(data).digest('hex') + '  ' + name);
  }
  writeFileSync(join(destination, 'SHA256SUMS'), sums.join('\n') + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [repo, commit, destination, ...extra] = process.argv.slice(2);
    if (!destination || extra.length) throw new Error('Usage: node assemble.mjs <git-repo> <full-commit-id> <new-output-directory>');
    await assemble(repo, commit, destination);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
