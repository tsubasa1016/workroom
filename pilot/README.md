# P2-AUTH-001 local authentication pilot

This Tier 3 vertical slice is for single-operator use on a trusted local development machine. It requires the preinstalled Node dependencies and the three pinned, locally available images in `compose.yaml`. Run all commands from `pilot/`.

## Start a fresh local stack

```sh
npm test
npm run bootstrap
docker compose -p p2-auth-local up -d --pull never --no-build
curl --retry 30 --retry-connrefused --retry-delay 2 -fsS -o /dev/null \
  http://127.0.0.1:8187/realms/pilot/.well-known/openid-configuration
```

Bootstrap creates a private `.runtime/` directory (0700) with mode 0600 environment files. It validates the bundled realm manifest before generating credentials. Re-running it checks the existing files' ownership and permissions and leaves them in place. Keep the directory paired with its database volume. PostgreSQL only runs `init-db.sh` on an empty data directory. If initialization is interrupted, investigate locally and preserve any volume that holds data. Recreating a new disposable stack requires a fresh volume and matching credentials.

Fresh installs run the original schema in the `pilot` database and then apply `workroom-upgrade.sql` there. Keycloak imports the new `pilot` realm with the Workroom login theme selected. Continue to **Provision a pilot user** below.

## Project Overview and search

Dashboard project links and newly created projects open `/projects/:id/overview`. Overview is the first project tab. Existing bare project links at `/projects/:id` still open Backlog, and existing issue and filter links keep their paths.

Owners, editors and viewers can read the Overview for projects they can already access. Issue progress counts the project's current Open, In progress and Done issues. The completion percentage is the share marked Done, rounded down. Needs attention shows up to ten unfinished issues that are overdue or unassigned, with overdue issues first. Today uses UTC. Today's milestones appear under Upcoming. Past milestones are grouped by date without assigning a completion status.

Owners can edit the project brief (up to 2,000 characters) and optional roster display labels (up to 120 characters) on Overview. Save an empty value to clear it. Labels apply only within the project and are removed when the membership is revoked. The roster includes the owner, shows each person's project role and app ID, and marks the signed-in reader as **You**. App IDs distinguish people with identical labels. Owners continue to manage access in the Access tab.

Use **Search** in the workspace navigation to search issue titles across accessible projects at `/search`. While signed in, an old `/?q=...` bookmark redirects to the equivalent same-origin search. Search accepts a single query of up to 120 characters and returns up to 100 matches.

### Apply only the Overview migration

For a database already running the Workroom schema, apply the additive `overview-upgrade.sql` before starting the updated app. Fresh installations get the same columns from `workroom-upgrade.sql`. The standalone migration is transactional and idempotent. It adds nullable columns for the brief and display labels and preserves existing rows and grants.

```sh
docker compose -p p2-auth-local stop app &&
docker compose -p p2-auth-local exec -T db \
  psql -X -v ON_ERROR_STOP=1 --username postgres --dbname pilot -f - \
  < overview-upgrade.sql &&
docker compose -p p2-auth-local up -d --pull never --no-build
```

If the database predates the Workroom schema, follow the full upgrade below. For the Overview-only upgrade, the existing Keycloak configuration needs no changes.

## Upgrade an existing local stack

Use the existing `p2-auth-local` Compose project, runtime directory and database volume. Run these commands from `pilot/` after the coordinated Workroom app and SQL files are present. With the existing database service running, stop the app and apply the migration to the application database.

```sh
docker compose -p p2-auth-local stop app &&
docker compose -p p2-auth-local exec -T db \
  psql -X -v ON_ERROR_STOP=1 --username postgres --dbname pilot -f - \
  < workroom-upgrade.sql
```

Continue after `psql` exits successfully. On failure, leave the app stopped and investigate the SQL error locally. The migration runs in a transaction and can be repeated. The first-init scripts run only on an empty volume.

```sh
docker compose -p p2-auth-local up -d --pull never --no-build
curl --retry 30 --retry-connrefused --retry-delay 2 -fsS -o /dev/null \
  http://127.0.0.1:8187/realms/pilot/.well-known/openid-configuration
```

Sign in to the [master administration console](http://127.0.0.1:8187/admin/master/console/) in the operator profile, as described under **Provision a pilot user**. Open the [pilot realm Themes settings](http://127.0.0.1:8187/admin/master/console/#/pilot/realm-settings/themes). Confirm the selected realm is **pilot**. Under **Login theme**, note the current selection for rollback, select **workroom**, and save. If **workroom** is already selected, the realm is configured. If it is absent, check that the updated Keycloak service has the read-only theme mount before continuing. This changes only the pilot login theme and preserves existing accounts and passwords. To revert the branding, select the previous value in the same menu and save.

In a pilot user's separate browser profile, open [Workroom](http://localhost:4327/) and choose **Sign in with Keycloak**. Workroom requests a fresh Keycloak sign-in even when the browser already has a Keycloak SSO session. Confirm the teal Workroom header and mint W appear on the Keycloak page at `127.0.0.1:8187` and that sign-in returns to Workroom.

To switch accounts in the same browser, sign out of Workroom and choose **Sign in with Keycloak** again. If Keycloak shows a remembered username on the password page, select the restart control beside that name to return to the editable sign-in form. Enter the other pilot account's username and password.

## Provision a pilot user

Use a dedicated operator browser profile for the [master administration console](http://127.0.0.1:8187/admin/master/console/). If you use the local bootstrap account, read its password in a private editor from the `KC_BOOTSTRAP_ADMIN_PASSWORD` entry in `.runtime/idp.env` (or the paired runtime directory). Keep credentials local and out of terminal output, chat, and recordings.

1. Sign in with your master administrator account in the operator profile and open the [pilot user list in the Keycloak administration console](http://127.0.0.1:8187/admin/master/console/#/pilot/users). Confirm the selected realm is **pilot**. Choose **Add user**, enter a username, first name, last name and email, and create the enabled user. Leave realm and client role mappings at their defaults.
2. On the user's **Credentials** tab, choose **Set password**, enter and confirm an initial password, and leave **Temporary** enabled. Share it with the user privately. Keycloak prompts the user to replace it on first sign-in.
3. The user opens [Workroom](http://localhost:4327/) in their own browser profile, selects **Sign in with Keycloak**, and enters their pilot username and password. After setting their new password and returning to Workroom, they send the **Your app ID** value on the home page to the relevant project owner.
4. The project owner opens the project, selects **Access**, enters the user's app ID under **Project access**, selects **Editor** or **Viewer**, and chooses **Grant access**. **Editor** grants project read and edit access within the role's permissions. **Viewer** grants read-only access. The owner can change the role or remove access on the same screen. The user can reload Workroom to see the project with their current access.

Workroom assigns **Owner** to the creator of each project. Only that project's owner can grant Editor or Viewer access to it. Pilot users cannot grant themselves access to an existing project. Workroom project roles grant no Keycloak administrative access. Use the master administrator account only for Keycloak operations and pilot credentials for Workroom sign-in.

## Private user profile

The Dashboard and Search navigation link to `/profile`. The page uses the current app session, has `Cache-Control: no-store`, and shows the signed-in user's app ID, current projects and roles, and up to 10 assigned unfinished issues from those projects. Issues are ordered by finish date with undated issues last, then by title and ID.

Before starting the updated app against an existing database, apply `profile-upgrade.sql` as the schema owner in the `pilot` database. For a pre-Workroom database, first apply `workroom-upgrade.sql` as described above. The profile migration is transactional and safe to rerun. It appends three nullable `varchar(120)` columns to `pilot.identities` in this order: `given_name`, `full_name`, `preferred_username`. Fresh installs create the same columns in `schema.sql`. Existing identity IDs and sessions are preserved.

Sign-in requests `openid profile`. The app saves only the optional display fields `given_name`, `name` (as `full_name`), and `preferred_username` from the validated ID token. Values are trimmed and discarded when blank, invalid, or over 120 UTF-16 code units. A successful sign-in refreshes all three saved fields. If none are present, the greeting says “Welcome, Workspace user,” and the profile shows an unavailable name and asks the user to sign out and sign in again. The username row appears only when a username is available. Project roster labels remain project-scoped. Any separate Hermes backfill must match both issuer and subject in the pilot realm.

## Hermes acceptance

Stop the local stack if it is running because both stacks use the same two loopback ports. The acceptance project has a separate volume and separately generated administrator credentials.

```sh
docker compose -p p2-auth-local stop
npm run bootstrap -- --acceptance
PILOT_RUNTIME_DIR=.runtime-acceptance docker compose -p p2-auth-acceptance up -d --pull never --no-build
npm run acceptance -- --throwaway --restart
```

The script waits for Keycloak discovery and the app, then uses the master-realm admin API to create two synthetic pilot-realm accounts with random passwords. Its admin-only credential exchange uses Keycloak's bundled master `admin-cli`. Application users go through the actual Keycloak login form in separate in-memory cookie jars followed by the authorization-code redirect to the app. The script checks browser binding and callback replay rejection, identity stability and separation, unauthorized and CSRF denial, owner and member permissions, search and filter visibility, status updates, revocation in an existing session, and local sign-out. It also verifies that the same owner's second project stays hidden while the member has access to the first. The Overview checks cover empty and populated projects, owner edits and CSRF denial, viewer read-only access, roster and brief isolation, duplicate fields, and legacy search and Backlog links. It attempts to remove its synthetic Keycloak accounts afterward and prints fixed stage names on failure.

With `--restart`, the runner stops and starts the full `p2-auth-acceptance` Compose project after revocation, keeping its database volume. After both services respond, it checks that both existing sessions retain their app IDs, the owner can still access the project and issue through direct URLs, search and the saved filter, and the revoked member still receives direct read and write denials and sees no issue result link. It then signs in the member with a fresh cookie jar and checks the same app ID and continued denial. Omit `--restart` to run the acceptance checks without restarting the stack.

The runner also checks both users' personalized Dashboard and Search greetings, fresh profile empty states, private profile access, `no-store`, current project roles, and assigned work visibility. It checks profile updates immediately after demotion and revocation and still checks stale project, issue, and filter links and direct write denials. After signing out from the profile, it checks that the page requires sign-in, then signs in as the owner using the same member browser cookie jar and verifies the owner's app ID, profile, and project visibility.

After verification, discard the throwaway volume with `PILOT_RUNTIME_DIR=.runtime-acceptance docker compose -p p2-auth-acceptance down -v`. This deletes the acceptance database contents.

## Security boundary

- Host publishing is restricted to IPv4 loopback. Keycloak and Node share a container network namespace so OIDC backend calls reach the same issuer and port as the browser. The app checks the fixed `localhost:4327` Host and exact mutation Origin. Its listener needs to be reachable by Docker's port forwarding. The database has no published port and uses an internal bridge, separate databases and login roles. Application tables live in a dedicated schema.
- The only permitted HTTP OIDC endpoints are the bundled realm's exact discovery, token and JWKS URLs. Redirects on those backend requests are rejected. Authorization, token and JWKS metadata must match the fixed realm. The installed OIDC library checks state, nonce, PKCE, token issuer, audience and the RS256 signature. Five-minute attempts are bound to an opaque browser cookie and consumed with one atomic deletion. Identity uniqueness is the issuer and subject pair. Email and display name are ignored for identity.
- Eight-hour app sessions use random opaque cookies and SHA-256 digests in PostgreSQL. Cookies are HttpOnly, host-only and SameSite=Lax. The loopback HTTP setup uses cookies without the Secure attribute. All authenticated mutations require an exact Origin and a session-bound CSRF token. The anonymous login form uses exact Origin and the callback uses the browser-bound one-time attempt. Treat local users, browser extensions, other localhost services and Docker access as trusted.
- Membership is checked from PostgreSQL on each data request. Direct project reads and writes acquire the same project row lock as revocation and check membership after acquiring it. Search uses a statement-level membership check. Requests begun after a committed revoke lose access even with an existing app session. Already delivered pages and responses already being processed can contain results from before revocation.
- **Sign out** deletes this app session. Keycloak SSO and other app browser sessions remain active. To end Keycloak SSO, sign out of the pilot realm in the same browser through the [pilot account console](http://127.0.0.1:8187/realms/pilot/account/). This app has no front-channel or back-channel logout integration. A Keycloak logout, account disable or password reset does not automatically remove existing app sessions. Project revocation takes effect independently of Keycloak SSO.
- Pilot limits include HTTP, one organization, basic title search, owner-created status filters, and manual Keycloak account provisioning. Multi-organization support, extensible roles, attachments, audit history, notifications, and advanced search are outside this pilot. There is no production or public deployment support.

## Review status

Docker acceptance, independent Tier 3 review, and Product Owner approval are pending. Metered review has no approval yet.
