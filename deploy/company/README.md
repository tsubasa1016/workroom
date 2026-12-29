# Workroom company deployment

[简体中文](./README.zh-CN.md)

**Staging only.** Corporate TLS, full browser flows and recovery still need site evidence. Production approval is pending.
Keep this runbook alongside the pinned source. Record the release tag and full commit SHA with the deployment.

## 1. Prepare a dedicated VM

- Use supported Linux, Docker Engine 28+ for loopback publishing, Compose v2, Node.js 24+, Bash, GNU tar, gzip, awk, sha256sum, mountpoint and findmnt. The checkout option also needs Git.
- Arrange a same-VM host reverse proxy, two internal DNS records, TLS chains, firewall changes, a management VPN, protected storage and two test users. Public inbound access is unnecessary.
- Limit Docker and local shell access to trusted operators. Plan capacity from staging measurements and allow room for builds, database growth and recovery.
- This is a source kit. Stage the exact PostgreSQL 17 and Keycloak 26.8.2 image digests in `compose.yaml` and Node 24 base digest in `../../app/Dockerfile`, or allow approved pulls.
- The build runs `npm ci` against `../../app/package-lock.json`. For disconnected sites, pre-stage digest-preserving image mirrors and all locked npm artifacts reachable by the builder. Rehearse offline first. No prebuilt air-gapped image is supplied.

Use a fresh Bash session without exported `COMPANY_*`, `COMPOSE_*` or application overrides. Disable tracing. Stop on errors.
Start in a new private download directory outside any checkout. Keep the same shell through startup.
At the prompt, set `commit` from the independently approved release record for the intended tag. Use the full 40-character lowercase hexadecimal commit SHA. Stop if the record is unavailable or the tag points to a different commit.

```bash
set -euo pipefail
umask 077
IFS= read -r -p 'Approved full commit SHA: ' commit
[[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid commit SHA' >&2; exit 1; }
prefix=workroom-${commit}-clean
kit=$prefix.tar.gz
printf '%s\n' "$kit"
```

## 2. Obtain one approved source

**Clean kit.** Download the tagged release’s clean archive (`workroom-<commit>-clean.tar.gz`) and `SHA256SUMS` into this directory. Require the exact filename printed above. If needed, arrange a controlled transfer through an authorized release custodian.
Avoid generated source archives. Authenticate the manifest against an independently approved copy or digest before trusting it.

The assembler writes a lowercase SHA-256, two spaces and a basename for each of two kits.
Check exactly one clean record. Checking the entire manifest here would also require the other archive.

```bash
test -f "$kit" && test ! -L "$kit" || exit 1
awk -v name="$kit" '
  $NF==name {
    if (substr($0,67)!=name) exit 1
    if (substr($0,65,2)!="  " || substr($0,1,64) ~ /[^0-9a-f]/) exit 1
    print
    count++
  }
  END { if (count!=1) exit 1 }
' SHA256SUMS | sha256sum --check --strict -
# Continue only on success and an explicit OK for the printed filename.
mkdir -m 700 unpack
tar -tzf "$kit" | awk -v root="$prefix" -F/ '
  $1!=root || /(^|\/)\.\.?($|\/)/ {exit 1}
  END {if (!NR) exit 1}'
tar -tvzf "$kit" | awk '!/^[-d]/ {exit 1}'
(umask 022; tar --extract --gzip --file="$kit" --directory=unpack --no-same-owner --no-same-permissions)
ROOT="$PWD/unpack/$prefix"
```

Extract as an unprivileged operator. The checks expect only files and directories under the exact clean prefix.
Keep the verified tree intact, including `app/`, which supplies the company build, database scripts, theme and realm template.

**Checkout alternative.** Skip the kit block. Use a fresh trusted checkout already pinned to the approved full commit.
Create the checkout with umask 022 inside a private parent so container users can read mounted SQL and theme files. Return to umask 077. From its root, reject local changes and extra files, including ignored build inputs.

```bash
test "$(git rev-parse HEAD)" = "$commit"
changes=$(git status --porcelain --untracked-files=all --ignored)
test -z "$changes"
ROOT=$PWD
```

## 3. Record site inputs

Replace the examples below. Record the source root, origins, realm, ports, CA choice, runtime path and responsible operators in the change record.
Use distinct lowercase HTTPS DNS names without trailing slashes, paths or explicit default ports.
Realm names match `[a-z0-9][a-z0-9-]{0,62}` and exclude `master`. Choose distinct unused ports from 1024 through 65535.

```bash
cd "$ROOT/deploy/company"       # working directory for all remaining commands
APP_ORIGIN=https://workroom.example.invalid
IDP_ORIGIN=https://sso.example.invalid
REALM=company
ISSUER=$IDP_ORIGIN/realms/$REALM
APP_PORT=14327
IDP_PORT=18187
PARENT=/srv/workroom
RUNTIME=$PARENT/company-runtime
CA_PEM=''                       # public CA
# CA_PEM=/etc/company/roots.pem  # corporate CA only, uncomment to select
```

## 4. Configure private routing before login

Implement these rules in the site proxy and firewall. The examples assume TCP 443 and the worksheet ports.

| Source | Destination and allowed paths | Forwarding or restriction |
| --- | --- | --- |
| Corporate clients and VM | `workroom.example.invalid:443` all app paths including `/callback` | HTTP `127.0.0.1:14327` → app 4327 |
| Corporate clients, VM and app bridge | `sso.example.invalid:443` only `/realms/company/` subtree and `/resources/` | HTTP `127.0.0.1:18187` → idp 8080 |
| Management network/VPN only | Same SSO host, additionally `/admin`, its subtree/API and `/realms/master/` subtree | Same IdP upstream, including console and master login |
| App and IdP | Separate internal Docker networks → `db:5432` | No host database binding |
| Other sources or routes | Unknown hosts, remaining IdP paths, external upstream access and Keycloak management port 9000 | Deny by default |

- Substitute the chosen realm throughout. Permit discovery, login, account, token and signing keys within its subtree. Reject ambiguous encodings and traversal before matching normalized paths.
- Resolve both names to the private proxy from clients and VM. The app container must reach the same SSO name over HTTPS via internal DNS or hairpin routing. Allow that bridge through the host firewall.
- Serve complete trusted chains, enforce HTTPS and HSTS, reject unknown or mismatched SNI and Host. Leave port 80 closed or redirect only known hosts to their fixed HTTPS origins.
- Preserve canonical Host including any nondefault port and pass Origin unchanged, including absence. Workroom checks Host on every request and requires the exact app Origin on POST.
- Strip incoming `Forwarded` and all `X-Forwarded-*`. For Keycloak set `X-Forwarded-Proto=https`, `X-Forwarded-Host` to the external SSO authority, `X-Forwarded-Port` to its TLS port and `X-Forwarded-For` to the verified client IP. Apply ACLs using that trusted address.
- Exclude cookies, query strings, authorization headers and request bodies from logs. Install corporate CA trust on VM and browser devices. The next steps configure Node on host and in app.

## 5. Bootstrap once and start

Create a new operator-owned parent outside source and build contexts. Have IT provision it if sudo is unavailable.
Use an absolute runtime path containing only letters, digits, dots, underscores, slashes and hyphens. Leave the runtime itself absent.

```bash
sudo mkdir -m 700 "$PARENT"
sudo chown "$(id -u):$(id -g)" "$PARENT"
args=("$RUNTIME" "$APP_ORIGIN" "$ISSUER" "$APP_PORT" "$IDP_PORT")
if [[ -n "$CA_PEM" ]]; then
  node bootstrap.mjs "${args[@]}" "$CA_PEM"
else
  node bootstrap.mjs "${args[@]}"
fi
```

Corporate bundles must contain only PEM CA certificates. Bootstrap copies the bundle, generates a unique project and writes the realm and independent credentials under mode 0700 with 0600 env files.
Never source env files, print rendered configuration or copy credentials into tickets.

**Every session**, start a clean Bash shell as in section 1. Run the safety settings below first, set `ROOT` to the verified absolute source root and `commit` to the deployed full SHA from the independently approved release record for that deployment. Repeat section 3 with recorded values, then rebuild the array below. Skip bootstrap on subsequent sessions.

```bash
set +x
set -euo pipefail
umask 077
```

Record the generated `COMPANY_PROJECT` value alone from `compose.env` in the deployment record. Set `EXPECTED_PROJECT` from that independent record each session. Always use it for Compose, including backup and recovery.

```bash
[[ ${commit:?} =~ ^[0-9a-f]{40}$ && ${ROOT:?} == /* && "$PWD" == "$ROOT/deploy/company" ]]
: "${APP_ORIGIN:?}" "${IDP_ORIGIN:?}" "${REALM:?}" "${ISSUER:?}" "${APP_PORT:?}" "${IDP_PORT:?}"
: "${PARENT:?}" "${RUNTIME:?}" "${CA_PEM?}" "${EXPECTED_PROJECT:?}"
[[ "$RUNTIME" == "$PARENT/company-runtime" && -r "$RUNTIME/compose.env" ]]
[[ "$EXPECTED_PROJECT" =~ ^workroom-[0-9a-f]{24}$ ]]
grep -Fxq "COMPANY_PROJECT=$EXPECTED_PROJECT" "$RUNTIME/compose.env"
stack=(docker compose --env-file "$RUNTIME/compose.env" -f compose.yaml)
if [[ -f "$RUNTIME/company-ca.pem" ]]; then
  [[ -n "$CA_PEM" ]]
  stack+=(-f compose.ca.yaml)
  export NODE_EXTRA_CA_CERTS="$RUNTIME/company-ca.pem"
elif [[ -n "$CA_PEM" ]]; then
  exit 1
fi
"${stack[@]}" config --quiet
services=$("${stack[@]}" config --services | LC_ALL=C sort)
[[ "$services" == $'app\ndb\nidp' ]]
```

Only for initial provisioning, include the temporary administrator override.

```bash
"${stack[@]}" -f compose.bootstrap.yaml config --quiet
"${stack[@]}" -f compose.bootstrap.yaml up -d --build
"${stack[@]}" ps
```

Expect healthy `db`, running `app` and `idp`, and only the two loopback publications. Wait for HTTPS discovery to return 200.

## 6. Hand over administration and grant access

1. From management, open `https://sso.example.invalid/admin/master/console/`. Retrieve `workroom-bootstrap` credentials from runtime `admin.env` through approved secret handling.
2. In `master`, create a named permanent administrator with the required admin privileges. Verify administration in a separate session, then use it to delete the temporary account.
3. Recreate Keycloak without the temporary override, confirm named access again and retire `admin.env` per policy.

```bash
"${stack[@]}" up -d --no-deps --force-recreate idp
```

4. Select the company realm. Verify public client `pilot-app`, authorization code with PKCE S256, sole redirect `https://workroom.example.invalid/callback` and sole web origin `https://workroom.example.invalid` using actual site names. No wildcard, client secret or service account is needed.
5. Under Users create enabled company accounts with usernames and securely delivered temporary passwords. Complete required profile and password changes at login. There are no seeded users, self-registration or email login.
6. Each user signs in and provides **Your app ID** through a trusted channel. The project creator owns the project. On **Access** under **Project access** the owner enters the verified app ID, selects **Editor** or **Viewer** and chooses **Grant access**.

## 7. Validate and record evidence

Run on the VM after Keycloak is ready.

```bash
node smoke.mjs "$APP_ORIGIN" "$ISSUER" "$APP_PORT"
```

Expect `HTTPS discovery, login initiation, and authorization form passed.` This checks exact endpoints, S256, account links, wrong Host (400), missing/wrong Origin (403), login persistence, redirect and Secure HttpOnly login cookie. It stops at the authorization form.

- From a second corporate device verify trusted TLS on both names, denial of admin/API and master login, and no remote access to upstream, database or management ports.
- In separate browser profiles sign in as A and B. Confirm return via the exact callback, Secure HttpOnly host-only `__Host-workroom_session`, and local logout denying access on refresh. Keycloak SSO may remain active.
- Have A create two projects. B must see neither, including by direct URL. Grant Viewer on one and verify read-only access. Change to Editor and verify a saved edit. The other project stays private.
- Choose **Remove access** and retry the saved URL and edit in B’s active session. Both must fail. Restore Viewer and verify read-only access returns only there.
- Record commit, trusted checksum, versions, date, sanitized outcomes and recovery evidence. **No-go** on any failure or missing evidence. Keep staging isolated pending independent security and deployment review and Product Owner production approval.

## 8. Operate and troubleshoot

Run only the lines needed. The last four commands stop and restart the stack.

```bash
"${stack[@]}" ps
"${stack[@]}" logs --tail 50 app idp db
"${stack[@]}" stop app idp
"${stack[@]}" stop db
"${stack[@]}" start db
# Wait for healthy db before starting the remaining services.
"${stack[@]}" start idp app
```

Inspect logs privately and redact before sharing. Repeat smoke after restart.
This single VM has no HA or configured restart policy. Check service state after every reboot. Preserve the named `db-data` volume.

| Symptom | Check |
| --- | --- |
| Bootstrap refuses inputs | Check new path, parent permissions, canonical URLs, distinct ports and CA-only PEM. Never overwrite an existing runtime. |
| 502 or login timeout | Check bindings, DB health, IdP readiness, bridge DNS and firewall route to SSO. |
| TLS or discovery failure | Check SAN, full chain, clock, host and browser roots, CA override and exact issuer without redirects. Never disable verification. |
| 400, 403 or invalid redirect | Compare Host, POST Origin, forwarded HTTPS authority and exact client callback. Check VPN ACLs for administration. |
| Missing project | Confirm realm, signed-in app ID and owner grant. Keycloak disablement does not automatically revoke existing app sessions. Ownership cannot be reassigned. |

## 9. Back up, recover and upgrade

After administrator retirement, block ingress and freeze administration. Keep DB running. Repeat the entire section 5 session setup immediately before backup. Use a restricted encrypted mount outside source and runtime. Set `BACKUP_MOUNT` to its absolute mountpoint and `EXPECTED_SOURCE` to the approved encrypted storage source as reported by findmnt, both from the site record. Confirm encryption with IT, available space and permissions. A mount check alone cannot establish encryption. Treat role hashes and runtime files as secrets.

```bash
: "${commit:?}" "${RUNTIME:?}" "${EXPECTED_PROJECT:?}" "${BACKUP_MOUNT:?}" "${EXPECTED_SOURCE:?}"
[[ ${commit} =~ ^[0-9a-f]{40}$ && ${#stack[@]} -ge 6 && -d "$RUNTIME" ]]
running=$("${stack[@]}" ps --status running --format '{{.Project}} {{.Service}}' | LC_ALL=C sort)
expected=$(printf '%s %s\n' "$EXPECTED_PROJECT" app "$EXPECTED_PROJECT" db "$EXPECTED_PROJECT" idp)
[[ "$running" == "$expected" ]]
"${stack[@]}" exec -T db pg_isready -U postgres
[[ "$BACKUP_MOUNT" == /* && "$BACKUP_MOUNT" != / ]]
BACKUP=$(
  cd -P -- "$BACKUP_MOUNT" || exit 1
  [[ "$PWD" == "$BACKUP_MOUNT" && -w . ]] || exit 1
  mountpoint -q . || exit 1
  source_device=$(findmnt -rn -M "$PWD" -o SOURCE) || exit 1
  [[ "$source_device" == "$EXPECTED_SOURCE" ]] || exit 1
  directory=$(mktemp -d ./workroom.XXXXXXXX) || exit 1
  printf '%s/%s\n' "$PWD" "${directory#./}"
)
: "${BACKUP:?}"
"${stack[@]}" stop app idp
"${stack[@]}" exec -T db pg_dumpall -U postgres --roles-only > "$BACKUP/roles.sql"
for database in pilot keycloak; do
  "${stack[@]}" exec -T db pg_dump -U postgres -Fc -C "$database" > "$BACKUP/$database.dump"
  "${stack[@]}" exec -T db pg_restore --list < "$BACKUP/$database.dump" >/dev/null
done
tar -C "$RUNTIME" --exclude=./admin.env -czf "$BACKUP/runtime.tar.gz" .
printf '%s\n' "$commit" > "$BACKUP/commit"
"${stack[@]}" start idp app
```

If preflight fails, leave writers running and correct the inputs or mount. Keep the mount online throughout. Any failure from `stop` onward can leave either writer down because Bash exits on error. Keep ingress closed, quarantine partial backups and repeat the session setup in a fresh shell. Inspect `"${stack[@]}" ps -a`. If the original DB is healthy and safe to resume, run `"${stack[@]}" start idp app`, check both are running and repeat section 7 before reopening, including after a successful backup. If restart or validation fails, keep ingress closed and escalate to the DBA and incident owner. Retain encrypted off-host copies, matching source, image digests and proxy settings. Test recovery regularly.

1. On an isolated recovery VM with separate storage and private DNS, restore matching source and protected runtime at the original paths. Keep app and IdP stopped. Never connect recovery to live data.
2. Use a fresh compatible PostgreSQL 17 cluster without application initialization. Have the DBA reconcile existing postgres credentials and reviewed role SQL, including `pilot_app` and `pilot_keycloak`. Restore both archives with `pg_restore --create` via the maintenance database, preserving owners and grants. Verify runtime passwords match.
   **Isolated recovery only.** Role and application dumps omit maintenance database ACLs. Before starting writers, have the DBA run this part of `app/init-db.sh` as postgres on the recovery cluster only. Do not rerun initialization.

   ```sql
   REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
   ```

   Run this read-only check on the restored cluster. Require eight rows with actual matching expected. Each role must have CONNECT only to its own database among these four. Stop and reconcile any mismatch, including inherited grants, before proceeding.

   ```sql
   SELECT role_name, db_name,
          has_database_privilege(role_name, db_name, 'CONNECT') AS actual,
          db_name = own_db AS expected
   FROM (VALUES ('pilot_app', 'pilot'), ('pilot_keycloak', 'keycloak'))
        AS roles(role_name, own_db)
   CROSS JOIN (VALUES ('pilot'), ('keycloak'), ('postgres'), ('template1'))
        AS databases(db_name)
   ORDER BY role_name, db_name;
   ```

3. Attach the recovered cluster to the recovery project's `db-data` volume while offline. Validate health, start the matching stack without bootstrap, repeat section 7 and verify known records and memberships before any approved cutover.
4. Before upgrades rehearse migrations and rollback in isolation. Take a coordinated backup using the deployed commit and retain the old tree. In a fresh shell, repeat sections 1 and 2 with the new tag’s independently approved full commit SHA and clean archive. Rebuild the section 5 stack array from the new verified tree with the existing runtime, project and CA choice. Skip bootstrap. Follow release-specific migration instructions. DB init runs only on empty storage and realm import skips existing realms.
5. If checks fail, close ingress and stop writers. Restore the matched pre-upgrade databases, roles, runtime and previous build in isolation before switching back. Reconcile later writes explicitly. Regenerating files cannot rotate live passwords or migrate an issuer.

## WR-I18N-001 language rollout

Workroom defaults to English. The header stores English or Simplified Chinese
in a browser-local, host-only `__Host-workroom_language` cookie for one year
(Secure, HttpOnly, SameSite=Lax, Path=/). It survives logout and user changes.
Exclude Cookie and Set-Cookie from logs. No database upgrade is needed.

For an approved upgrade, follow the backup and change controls above. Use the
verified new source tree and existing runtime, project and CA configuration.
With the documented Bash stack array in `deploy/company`, run
`"${stack[@]}" build app`, then `"${stack[@]}" up -d --no-deps --force-recreate idp app`.
Keep the existing realm and database. Run the documented smoke checks after
readiness and verify the header, search, board scope and sign-out in both languages.

Fresh realm imports enable English and Simplified Chinese. For an existing
Workroom realm, open its **Realm settings → Localization**, enable
internationalization, add `en` and `zh-CN`, set English as default and save.
Confirm **Themes → Login theme** is `workroom`. Explicit login sends
`ui_locales` as a hint. Verify the login page separately. Keycloak determines
its locale and the master admin console is independently configured.
