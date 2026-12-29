import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { archive, assemble, cleanPaths, demoPaths, run, verifyCommit } from './assemble.mjs';
import { assertDockerEngineVersion, makeInstallation } from '../../deploy/demo/initialize.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const commit = (await run('git', ['-C', repo, 'rev-parse', 'HEAD'])).toString().trim();
const list = async (data, prefix) => (await run('tar', ['-tzf', '-'], { input: data })).toString()
  .trim().split('\n').filter(name => !name.endsWith('/')).map(name => name.slice(prefix.length + 1));
const checksum = data => createHash('sha256').update(data).digest('hex');
// git get-tar-commit-id reads only the first two 512-byte tar blocks.
const tarCommit = async tar => (await run('git', ['get-tar-commit-id'], { input: tar.subarray(0, 1024) })).toString().trim();

test('demo accepts Docker Engine versions at or above 28.0.0 by SemVer precedence', () => {
  for (const version of ['28.0.0', '28.0.0+build.01', '28.0.1-rc.1', '28.1.0', '29.0.0-rc.1']) {
    assert.doesNotThrow(() => assertDockerEngineVersion(version), version);
  }
  for (const version of ['9.99.99', '27.99.99+build', '28.0.0-rc.1', '28.0.0-beta.2+build']) {
    assert.throws(() => assertDockerEngineVersion(version), /^Error: Docker Engine 28\.0\.0 or later/, version);
  }
});

test('demo rejects malformed Docker Engine versions', () => {
  for (const version of ['', '<no value>', '28.0', 'v28.0.0', '028.0.0', '29.00.0', '29.0.00',
    '29.0.0-', '29.0.0-rc.01', '29.0.0-rc..1', '29.0.0+', '29.0.0+build..1', '29.0.0 junk', '29.0.0\n']) {
    assert.throws(() => assertDockerEngineVersion(version), /Could not verify the Docker Engine server version/, version);
  }
});

test('archives immutable Git files in a stable tar.gz with commit provenance', async () => {
  await verifyCommit(repo, commit);
  await assert.rejects(() => verifyCommit(repo, 'HEAD'), /full Git commit ID/);
  const names = ['README.md', 'RELEASE.md'];
  const first = await archive(repo, commit, names, 'sample');
  assert.deepEqual(first, await archive(repo, commit, names, 'sample'));
  assert.deepEqual(await list(first, 'sample'), names.toSorted());
  const tar = await run('gzip', ['-dc'], { input: first });
  assert.equal(await tarCommit(tar), commit);
  await assert.rejects(() => archive(repo, commit, ['app/not-a-release-file'], 'sample'), /Missing or invalid/);
  await assert.rejects(() => archive(repo, commit, ['deploy/company'], 'sample'), /Missing or invalid/);
});

test('each kit includes only its own English and Simplified Chinese guides', () => {
  for (const [paths, edition] of [[cleanPaths, 'company'], [demoPaths, 'demo']]) {
    assert.deepEqual(paths.filter(path => path.split('/').at(-1).startsWith('README')).sort(), [
      `deploy/${edition}/README.md`,
      `deploy/${edition}/README.zh-CN.md`,
    ]);
  }
});

test('allowlists isolate demo assets and omit local build and runtime material', () => {
  assert.ok(cleanPaths.some(path => path === 'deploy/company/bootstrap.mjs'));
  assert.ok(demoPaths.some(path => path === 'deploy/demo/initialize.mjs'));
  assert.ok(demoPaths.some(path => path === 'deploy/demo/paper-trail.sql'));
  assert.ok(cleanPaths.every(path => !path.startsWith('deploy/demo/')));
  assert.ok(demoPaths.every(path => !path.startsWith('deploy/company/')));
  for (const paths of [cleanPaths, demoPaths]) {
    assert.ok(paths.includes('app/i18n.js'));
    assert.ok(paths.includes('app/themes/workroom/login/messages/messages_zh_CN.properties'));
    assert.equal(paths.length, new Set(paths).size);
    assert.ok(paths.every(path => !/(?:^|\/)(?:test|node_modules|\.runtime|backup)(?:s)?(?:\/|$)|\.(?:env|sqlitedb|sqlite3?|db|pem|key|bak)$/i.test(path)));
  }
});

test('demo seed preserves profile identities and maps Chinese copy to the original project and schedule', () => {
  const seed = readFileSync(join(repo, 'deploy/demo/paper-trail.sql'), 'utf8');
  const guide = readFileSync(join(repo, 'deploy/demo/README.md'), 'utf8');
  // The fixture uses simple VALUES tuples with quoted strings and integer ranks.
  function rows(table) {
    const values = seed.split(`INSERT INTO ${table} (`)[1].split('VALUES')[1].split(';')[0];
    return Array.from(values.matchAll(/\(([^()]*)\)/g), ([, tuple]) =>
      Array.from(tuple.matchAll(/'([^']*)'|(\d+)/g), ([, value, rank]) => value ?? Number(rank)));
  }
  const id = n => '651f0000-0000-4000-8000-' + String(n).padStart(12, '0');
  const issuer = 'http://127.0.0.1:8187/realms/pilot';
  assert.deepEqual(rows('identities'), [
    [id(1), issuer, 'e2120000-0000-4000-8000-000000000001', 'Rowan', 'Rowan Folio', 'paper-owner'],
    [id(2), issuer, 'e2120000-0000-4000-8000-000000000002', 'Quinn', 'Quinn Ream', 'paper-editor'],
    [id(3), issuer, 'e2120000-0000-4000-8000-000000000003', 'Avery', 'Avery Quill', 'paper-viewer'],
  ]);
  const project = id(10);
  assert.deepEqual(rows('memberships'), [
    [project, id(2), 'editor', 'Quinn Ream'],
    [project, id(3), 'viewer', 'Avery Quill'],
  ]);
  assert.deepEqual(rows('projects'), [
    [project, id(1), '纸间文具订阅计划', '推出纸间文具订阅服务，从核对封面样稿到寄出首批订阅盒。', 'Rowan Folio'],
  ]);
  assert.deepEqual(rows('epics'), [
    [project, id(21), '设计系列文具'], [project, id(22), '筹备发货'],
  ]);
  assert.deepEqual(rows('milestones'), [
    [project, id(31), '确认付印', '2027-02-12'], [project, id(32), '寄出首批订阅盒', '2027-02-26'],
  ]);
  assert.deepEqual(rows('issues'), [
    [project, id(41), '选定纸张', 'done', 1, id(21), id(1), '2027-02-01', '2027-02-04'],
    [project, id(42), '核对封面样稿', 'in-progress', 2, id(21), id(2), '2027-02-05', '2027-02-12'],
    [project, id(43), '打包首批订阅盒', 'open', 3, id(22), id(2), '2027-02-15', '2027-02-26'],
  ]);
  assert.deepEqual(rows('dependencies'), [[project, id(42), id(43)]]);
  for (const table of ['projects', 'epics', 'milestones', 'issues']) {
    for (const row of rows(table)) {
      for (const field of row.slice(2, table === 'projects' ? 4 : 3)) {
        assert.ok(guide.includes(field), `Missing demo expectation: ${field}`);
      }
    }
  }
});

test('fresh installs have distinct project identifiers and credentials with stable fictional identities', () => {
  const realm = JSON.parse(readFileSync(join(repo, 'app/pilot-realm.json'), 'utf8'));
  const seed = readFileSync(join(repo, 'deploy/demo/paper-trail.sql'), 'utf8');
  const first = makeInstallation(realm);
  const second = makeInstallation(realm);
  assert.equal(first.realm.realm, 'pilot');
  assert.equal('users' in realm, false);
  assert.match(first.project, /^workroom-demo-[a-f0-9]{32}$/);
  assert.equal(first.project === second.project, false);
  const passwords = [first, second].flatMap(installation => [
    installation.postgres, installation.app, installation.keycloak,
    ...installation.accounts.map(account => account.password),
  ]);
  // Compare booleans so assertion failures do not report credential values.
  assert.ok(passwords.every(password => /^[a-f0-9]{64}$/.test(password)));
  assert.equal(new Set(passwords).size, 12);
  assert.deepEqual(first.accounts.map(account => account.id), second.accounts.map(account => account.id));
  for (const user of first.realm.users) {
    assert.ok(seed.includes(user.id) && seed.includes(user.username));
    assert.equal('realmRoles' in user || 'clientRoles' in user, false);
    assert.equal(user.credentials[0].value === user.username, false);
  }
});

const releaseCommit = process.env.WR_RELEASE_TEST_COMMIT;
test('complete kits match the allowlists, share provenance and verify with SHA256SUMS',
  { skip: !releaseCommit && 'Set WR_RELEASE_TEST_COMMIT to a full commit ID containing app/ and both deployments' }, async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'wr-release-test-'));
    try {
      const pack = directory => assemble(repo, releaseCommit, directory);
      const first = join(scratch, 'first');
      const second = join(scratch, 'second');
      await pack(first);
      await pack(second);
      for (const [variant, paths] of [['clean', cleanPaths], ['demo', demoPaths]]) {
        const name = 'workroom-' + releaseCommit + '-' + variant;
        const data = readFileSync(join(first, name + '.tar.gz'));
        assert.equal(checksum(data), checksum(readFileSync(join(second, name + '.tar.gz'))));
        assert.deepEqual((await list(data, name)).toSorted(), paths.toSorted());
        const tar = await run('gzip', ['-dc'], { input: data });
        if (variant === 'clean') {
          const realm = JSON.parse((await run('tar',
            ['-xOf', '-', name + '/app/pilot-realm.json'], { input: tar })).toString());
          assert.equal('users' in realm, false);
        }
        assert.equal(await tarCommit(tar), releaseCommit);
      }
      for (const cwd of [first, second]) await run('sha256sum', ['-c', 'SHA256SUMS'], { cwd });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

test('both kits supply the shipping build, read-only mounts and realm from app/', () => {
  const read = path => readFileSync(join(repo, path), 'utf8');
  const copies = [...read('app/Dockerfile').matchAll(/^COPY (.+) \.\/$/gm)]
    .flatMap(match => match[1].split(' '));
  const scripts = JSON.parse(read('app/package.json')).scripts;
  assert.deepEqual(Object.keys(scripts).sort(), ['start', 'test']);
  for (const [edition, paths] of [['company', cleanPaths], ['demo', demoPaths]]) {
    for (const path of paths) {
      assert.ok(path.startsWith('app/') || path.startsWith('deploy/' + edition + '/'), path);
      assert.doesNotMatch(path, /AGENTS\.md|CLAUDE\.md|AI_USAGE_POLICY|acceptance|^app\/(?:bootstrap|compose)/i);
      assert.ok(read(path).length, path);
    }
    const compose = read('deploy/' + edition + '/compose.yaml');
    assert.match(compose, /^      context: \.\.\/\.\.\/app$/m);
    const mounts = ['init-db.sh', 'schema.sql', 'ops/init-workroom.sh', 'workroom-upgrade.sql', 'themes/workroom'];
    for (const source of mounts) {
      assert.ok(compose.split('\n').some(line =>
        line.startsWith('      - ../../app/' + source + ':') && line.endsWith(':ro')), source);
    }
    for (const file of [...copies, ...mounts.slice(0, -1), 'Dockerfile', '.dockerignore', 'pilot-realm.json',
      'themes/workroom/login/theme.properties', 'themes/workroom/login/messages/messages_en.properties',
      'themes/workroom/login/resources/css/workroom.css']) {
      assert.ok(paths.includes('app/' + file), file);
    }
    const launcher = edition === 'company' ? 'company/bootstrap.mjs' : 'demo/initialize.mjs';
    assert.ok(read('deploy/' + launcher).includes('../../app/pilot-realm.json'));
  }
});
