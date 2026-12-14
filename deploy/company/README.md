# Company VM release candidate

WR-NET-RC-001 is a Tier 3 candidate for a fresh, dedicated Linux VM. The stack consists of Workroom, bundled Keycloak started in production mode, and a private PostgreSQL instance with separate application and Keycloak databases and roles. Workroom uses its existing public OIDC client with Authorization Code and PKCE. The client has no service account and needs no administrative role.

## VM and reverse proxy contract

Use a current, supported Linux Docker Engine (at least 28 for loopback publishing) with the Compose v2 plugin, Node.js 24 or newer for bootstrap and checks, and a customer-managed reverse proxy running on the same VM. Building the image needs access to the pinned base image and the locked npm tarballs, or approved mirrors providing those artifacts. The VM firewall and company network policy should restrict inbound access to the intended clients. Treat VM users with access to loopback ports or Docker as trusted operators.

Choose distinct DNS names for Workroom and Keycloak. Configure the proxy before testing login.

- Serve both names over HTTPS with valid certificates and complete chains. Use separate virtual hosts with an explicit default rejection for unknown authorities. Reject requests for the wrong HTTP Host or TLS virtual host. If HTTP listeners are enabled, redirect to the applicable configured HTTPS origin.
- Route Workroom to the configured loopback app port and Keycloak to the configured loopback IdP port. Preserve the exact configured Host, including an explicit nondefault HTTPS port, and the browser Origin. Never synthesize an Origin. Workroom compares Host on every request and Origin on POST. It derives its URLs and cookie policy from configuration.
- Discard incoming `Forwarded` and all `X-Forwarded-*` headers. For Keycloak, set `X-Forwarded-Proto` to `https`, `X-Forwarded-Host` to its exact external authority, `X-Forwarded-Port` to its external TLS port, and `X-Forwarded-For` to the verified client address. Keycloak consumes these values for proxied requests. Apply network allowlists to the actual trusted client address at the proxy.
- Restrict Keycloak administration to a management network or VPN. On the ordinary user listener, allow only the configured realm's `/realms/<realm>/` subtree and Keycloak's `/resources/` assets. Deny the master realm, `/admin` and its API, and all other paths by default. Apply policy to normalized paths and reject ambiguous encodings or traversal before forwarding. Users need the configured realm's account, login, token, and discovery paths. From the management network, allow the admin console and master realm login on the same canonical Keycloak origin. Keep Keycloak management and database ports private.
- Make the canonical Keycloak name resolve from the app container to the VM's HTTPS proxy on an address reachable from Docker. Use internal DNS or a supported hairpin route, with firewall access from the app bridge. The backend uses the same HTTPS issuer and certificate hostname as the browser. If using a corporate CA, supply a PEM CA bundle and install the appropriate trust chain on client machines as well.
- Keep TLS enforcement and HSTS at the proxy. Avoid logging authorization codes, cookies, credentials, or sensitive query strings. Verify upstream ports are reachable only on VM loopback and no database port is published.

## Fresh bootstrap

Substitute your DNS names, realm name and two unused loopback ports. The examples are placeholders. Use a protected parent directory outside the checkout on the VM. The runtime path must be new. Realm names use lowercase ASCII letters, digits and hyphens and exclude `master`. Use canonical HTTPS URLs with no trailing slash. Keycloak runs at its dedicated origin root, with the issuer path `/realms/<realm>`.

```bash
cd deploy/company
RUNTIME=/srv/workroom/company-runtime
APP_ORIGIN=https://workroom.example.invalid
ISSUER=https://sso.example.invalid/realms/company
node bootstrap.mjs "$RUNTIME" "$APP_ORIGIN" "$ISSUER" 14327 18187
```

For a corporate CA, append its PEM file path to the bootstrap command. Bootstrap copies the public CA material into the private runtime directory. It generates independent database and temporary administrator passwords, writes credential files with mode `0600` under a `0700` directory, and generates a unique Compose project name and realm file with a fixed HTTPS callback and web origin. It refuses to overwrite a runtime directory. Store the directory separately from source control, images and build contexts.

In Bash, use the same base command for the lifetime of this runtime. Start from a shell with no exported `COMPOSE_*` or `COMPANY_*` overrides. For corporate CA deployments, include the CA override on every invocation.

```bash
stack=(docker compose --env-file "$RUNTIME/compose.env" -f compose.yaml)
# For corporate CA deployments only
# stack+=(-f compose.ca.yaml)

"${stack[@]}" -f compose.bootstrap.yaml config --quiet
"${stack[@]}" -f compose.bootstrap.yaml up -d --build
"${stack[@]}" ps
```

Wait for Keycloak HTTPS discovery to respond. From the management network, use the generated temporary administrator credentials via your approved secret-handling procedure. Create an individually assigned administration account, verify access, and delete the bootstrap administrator using that account. Create or integrate real company users in the configured realm. There are no seeded users in that realm. Recreate the IdP without the bootstrap override and handle the temporary credential file through the company secret retention policy.

```bash
"${stack[@]}" up -d --no-deps --force-recreate idp
```

Keep the deployment's non-bootstrap runtime files with its named data volume and protect their backups. PostgreSQL init scripts run only on fresh data. Keycloak startup import skips a realm that already exists. Changing these generated files is insufficient for password rotation, changing the issuer, or migrating an existing deployment. Avoid printing rendered Compose configuration since it can expose credentials. Apply a separate approved operational procedure for credential rotation, backups and restore testing.

## Verification

Run the offline tests from the root of a full repository checkout. The release kit excludes the test files. The tests require no installed project dependencies or network.

```bash
node --test --test-isolation=none pilot/test/net-company.test.js
```

On an authorized fresh VM, use the bootstrap steps above, then run from this directory after the proxy and both apps are available. For corporate CA trust, set `NODE_EXTRA_CA_CERTS` to the PEM bundle before starting Node.

```bash
node smoke.mjs "$APP_ORIGIN" "$ISSUER" 14327
```

The smoke checks TLS discovery and exact endpoints, application links, rejected Host and Origin headers, the Secure login cookie, login-attempt persistence and the Keycloak authorization form. To verify the full callback and authorization path, sign in with an authorized company test account. Confirm return to the configured HTTPS app, a Secure host-only session cookie, project creation, and logout. With a second authorized account, verify access is denied before membership is granted and after it is revoked. From a regular company client, verify management routes are denied. On the VM verify both Docker host bindings are loopback-only. Run the existing localhost pilot suite and acceptance separately in an approved environment.

## Candidate limits

The app keeps its own sessions. Disabling a Keycloak account does not immediately revoke an existing Workroom session. Application offboarding and project owner transfer remain outstanding. Local logout ends the Workroom session. This is a single-VM candidate and needs authorized image build and clean-VM smoke evidence, independent Tier 3 review and Product Owner approval before production signoff.
