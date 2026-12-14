import { randomBytes } from 'node:crypto';
import { lstat, mkdir, writeFile, rename } from 'node:fs/promises';
import { validateRealm } from './auth.js';

const secret = () => randomBytes(32).toString('hex');
const args = process.argv.slice(2);
const acceptance = args[0] === '--acceptance';
const files = ['db.env', 'idp.env', 'app.env'];

try {
  if (args.length !== Number(acceptance)) throw new Error();
  await validateRealm();
  const runtime = new URL(acceptance ? './.runtime-acceptance/' : './.runtime/', import.meta.url);
  const existing = await lstat(runtime.pathname.slice(0, -1)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing) {
    if (!existing.isDirectory() || (existing.mode & 0o777) !== 0o700 ||
        existing.uid !== process.getuid()) throw new Error();
    for (const file of files) {
      const stat = await lstat(new URL(file, runtime));
      if (!stat.isFile() || (stat.mode & 0o777) !== 0o600 ||
          stat.uid !== process.getuid() || stat.nlink !== 1 || !stat.size) throw new Error();
    }
    console.log('Private bootstrap files already exist.');
  } else {
    const staging = new URL(`./${runtime.pathname.split('/').at(-2)}.tmp-${secret()}/`, import.meta.url);
    await mkdir(staging, { mode: 0o700 });
    const app = secret();
    const keycloak = secret();
    const contents = [
      `POSTGRES_PASSWORD=${secret()}\nPILOT_APP_PASSWORD=${app}\nPILOT_KEYCLOAK_PASSWORD=${keycloak}\n`,
      `KC_BOOTSTRAP_ADMIN_USERNAME=pilot-bootstrap\nKC_BOOTSTRAP_ADMIN_PASSWORD=${secret()}\nKC_DB_PASSWORD=${keycloak}\n`,
      `PGPASSWORD=${app}\n`,
    ];
    for (const [index, file] of files.entries()) {
      await writeFile(new URL(file, staging), contents[index], { mode: 0o600, flag: 'wx' });
    }
    await rename(staging, runtime);
    console.log('Private bootstrap files created.');
  }
} catch {
  console.error('Bootstrap failed. Check runtime path ownership, permissions and realm configuration.');
  process.exitCode = 1;
}
