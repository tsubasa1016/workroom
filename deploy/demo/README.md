# 纸间文具订阅计划 demo

[简体中文](README.zh-CN.md)

Use a disposable local Docker Engine 28.0.0 or later through `/var/run/docker.sock`, Docker Compose v2 installed as a system plugin, and Node.js 24 or later. The initializer checks the server version before generating credentials, writing runtime files or starting Compose. Versions use SemVer precedence, so `28.0.0-rc.1` is below the minimum. The app and sign-in use the stock pilot loopback ports, 4327 and 8187. The initializer requires both ports to be free. If the actual pilot is running, use a separate disposable host or VM. The first build may need to fetch the pinned images and install the app's locked dependencies inside its build image.

From the extracted demo kit, choose a new runtime directory outside the kit under an existing private parent:

```sh
node deploy/demo/initialize.mjs --start-disposable-demo /path/to/private/paper-trail-run
```

The initializer generates its own project name and project-scoped database volume, checks for resource collisions and starts the bundled Compose configuration on the local daemon. The app is at `http://localhost:4327`. Read `accounts.json` in the private runtime directory locally, and enter credentials at the Keycloak sign-in prompt. The other files in that directory also hold credentials. Keep the directory and Docker access private.

| Account | Profile | Project role |
| --- | --- | --- |
| `paper-owner` | Rowan Folio | Owner |
| `paper-editor` | Quinn Ream | Editor |
| `paper-viewer` | Avery Quill | Viewer |

The seed is applied once to the new PostgreSQL volume, and Keycloak imports the three ordinary accounts into the `pilot` realm on first startup. The project is fictional. Each fresh run needs a new runtime directory and free loopback ports. The launcher refuses to reuse an existing runtime path or resources and never removes volumes. For an unsuccessful run, inspect the exact printed project with `docker compose ps` using its private `compose.env` and the bundled Compose file. Reclaim resources by discarding the disposable host or VM after verification.

## Disposable Compose acceptance plan

1. Check `sha256sum -c SHA256SUMS` beside the archives. Extract the demo kit into a new directory on a disposable Docker host and run the initializer with a new private runtime path. Confirm the printed project has the `workroom-demo-` prefix and its own `<project>_db-data` volume. Inspect project-scoped Docker resource listings and verify both published ports use `127.0.0.1`. Use `stat` to check for mode 700 on the runtime directory and 600 on its files. Keep secret values out of captured evidence.
2. Open the app in separate browser sessions for each profile. Verify sign-in uses `/realms/pilot/`, each Profile page shows the expected name, and each profile can see 纸间文具订阅计划. On Overview, check the brief reads “推出纸间文具订阅服务，从核对封面样稿到寄出首批订阅盒。” Verify Rowan Folio, Quinn Ream and Avery Quill have the expected project roles.
3. On Board, verify 选定纸张 is Done, 核对封面样稿 is In progress, and 打包首批订阅盒 is Open. On Gantt, check the February 2027 ranges (1–4, 5–12 and 15–26 respectively), the dependency from 核对封面样稿 to 打包首批订阅盒, and the milestones 确认付印 (February 12) and 寄出首批订阅盒 (February 26). On Epics, verify the first two issues appear under 设计系列文具 and the third under 筹备发货.
4. As Editor, move an issue and check that Owner can see the change. As Viewer, check editing controls are absent and a project edit request using the Viewer's own session and CSRF token returns 404. As Owner, verify the project membership controls appear. Verify none of the three can administer Keycloak. Workroom project membership applies only within the project.
5. Reinvoke the initializer with the same runtime path while the first stack is running. Expect refusal and verify the first project's IDs and issue change persist. On another disposable host, run a fresh installation and check the same initial issue state, a different project and volume name, and different credentials without logging them. With an unrelated service occupying either pilot port, expect refusal before Compose startup and confirm that service remains running.
