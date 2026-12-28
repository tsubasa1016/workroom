# Workroom 企业部署

[English](./README.md)

**仅限预发布环境。** 企业 TLS、完整的浏览器操作流程和恢复流程仍需在部署现场验证并提供证据。生产部署尚待批准。
请将本操作手册与锁定版本的源码一同保存。在部署记录中注明发布标签和完整的提交 SHA。

## 1. 准备专用虚拟机

- 使用受支持的 Linux 系统，并准备 Docker Engine 28+（用于将端口发布到回环地址）、Compose v2、Node.js 24+、Bash、GNU tar、gzip、awk、sha256sum、mountpoint 和 findmnt。若采用检出源码的方式，还需要 Git。
- 在同一台虚拟机的宿主系统上配置反向代理，准备两条内部 DNS 记录、TLS 证书链、防火墙变更、管理 VPN、受保护的存储空间和两个测试用户。无需开放公网入站访问。
- 仅允许受信任的运维人员访问 Docker 和本地 shell。根据预发布环境的实测数据规划容量，并为构建、数据库增长和恢复预留空间。
- 本套件以源码形式提供。请按 `compose.yaml` 中指定的精确摘要预先准备 PostgreSQL 17 和 Keycloak 26.8.2 镜像，并按 `../../pilot/Dockerfile` 中指定的精确摘要准备 Node 24 基础镜像，或允许经批准的镜像拉取操作。
- 构建时会依据 `../../pilot/package-lock.json` 运行 `npm ci`。对于断网部署的站点，请预先准备保留原始摘要的镜像副本和锁定的全部 npm 构件，确保构建器可访问这些资源。先进行离线演练。本套件不提供可用于物理隔离环境的预构建镜像。

新开一个 Bash 会话，确保未导出 `COMPANY_*`、`COMPOSE_*` 或用于覆盖应用配置的环境变量。关闭命令跟踪。遇错即停。
在所有源码检出目录之外新建私有下载目录，从该目录开始操作。直至启动完成，始终使用同一个 shell。
出现提示时，根据目标标签对应的、经独立批准的发布记录设置 `commit`。必须使用完整的 40 位小写十六进制提交 SHA。若无法取得记录，或标签指向其他提交，请停止操作。

```bash
set -euo pipefail
umask 077
IFS= read -r -p 'Approved full commit SHA: ' commit
[[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid commit SHA' >&2; exit 1; }
prefix=workroom-${commit}-clean
kit=$prefix.tar.gz
printf '%s\n' "$kit"
```

## 2. 任选一种获批方式获取源码

**纯净源码包。** 将带标签的发布版本所附的纯净归档文件（`workroom-<commit>-clean.tar.gz`）和 `SHA256SUMS` 下载到当前目录。归档文件名必须与上方输出完全一致。如有需要，可安排由获授权的发布保管人员进行受控传输。
避免使用自动生成的源码归档。先依据经独立批准的清单副本或摘要验证清单的真实性，确认无误后方可信任。

打包工具为两个套件各写入一条记录，每条依次包含小写 SHA-256 摘要、两个空格和不含路径的文件名。
只校验纯净源码包对应的记录，且该记录必须恰好有一条。在这里校验整份清单还需要另一个归档文件。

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

以非特权运维用户身份解压。检查要求归档中只能有普通文件和目录，且都必须位于与纯净源码包前缀完全匹配的目录下。
保持已验证的源码树完整，包括 `pilot/` 目录。该目录提供企业部署所需的构建文件、数据库脚本、主题和领域（realm）模板。

**也可检出源码。** 跳过上述源码包操作。使用新检出的可信源码，确保已锁定到获批的完整提交 SHA。
在私有父目录中以 umask 022 检出源码，以便容器用户读取挂载的 SQL 和主题文件。随后恢复 umask 077。在检出目录的根目录执行以下检查。如有本地改动或额外文件（包括被 Git 忽略的构建输入文件），请停止操作。

```bash
test "$(git rev-parse HEAD)" = "$commit"
changes=$(git status --porcelain --untracked-files=all --ignored)
test -z "$changes"
ROOT=$PWD
```

## 3. 记录站点参数

替换以下示例值。在变更记录中注明源码根目录、各 HTTPS 源（origin）、领域、端口、CA 选择、运行时目录路径和负责的运维人员。
两个 HTTPS 源须使用不同的全小写 DNS 名称，不得带末尾斜杠、路径或显式指定的默认端口。
领域名称须匹配 `[a-z0-9][a-z0-9-]{0,62}`，且不得为 `master`。从 1024 至 65535（含两端）中选择两个不同且未占用的端口。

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

## 4. 在登录前配置内网路由

在站点代理和防火墙上实施以下规则。示例使用 TCP 443 端口和上方参数表中的端口。

| 来源 | 目标及允许访问的路径 | 转发方式或限制 |
| --- | --- | --- |
| 企业客户端和虚拟机 | `workroom.example.invalid:443` 的所有应用路径，包括 `/callback` | HTTP `127.0.0.1:14327` → app 4327 |
| 企业客户端、虚拟机和应用网桥 | `sso.example.invalid:443`，仅允许 `/realms/company/` 子树和 `/resources/` | HTTP `127.0.0.1:18187` → idp 8080 |
| 仅管理网络/VPN | 同一 SSO 主机，另允许 `/admin`、其子树及 API 和 `/realms/master/` 子树 | 同一身份提供方（IdP）上游服务，包括控制台和 master 领域登录 |
| 应用和 IdP | 各自独立的 Docker 内部网络 → `db:5432` | 不在宿主机上绑定数据库端口 |
| 其他来源或路由 | 未知主机、其余 IdP 路径、从外部访问上游服务以及 Keycloak 管理端口 9000 | 默认拒绝 |

- 将各处的示例领域替换为选定的领域。在该领域子树内允许访问服务发现、登录、账户、令牌和签名密钥端点。在匹配规范化路径之前，拒绝存在编码歧义或路径穿越的请求。
- 确保客户端和虚拟机均将两个域名解析到内网代理。应用容器必须能通过内部 DNS 或回流路由，使用 HTTPS 访问同一 SSO 域名。在宿主机防火墙上放行来自该网桥的相应流量。
- 提供完整且受信任的证书链，强制使用 HTTPS 和 HSTS，拒绝 SNI 或 Host 未知或两者不匹配的请求。保持 80 端口关闭，或仅将已知主机的请求重定向到各自固定的 HTTPS 源。
- 保留规范的 Host 值，包括任何非默认端口。原样传递 Origin，原请求中没有该头时也不要添加。Workroom 对每个请求都检查 Host，并要求 POST 请求的 Origin 与应用源完全一致。
- 移除入站请求中的 `Forwarded` 和所有 `X-Forwarded-*` 头。向 Keycloak 转发时，设置 `X-Forwarded-Proto=https`，将 `X-Forwarded-Host` 设为 SSO 对外地址的 authority 部分（主机名及可选端口），将 `X-Forwarded-Port` 设为其 TLS 端口，将 `X-Forwarded-For` 设为经验证的客户端 IP。依据该可信地址应用访问控制列表（ACL）。
- 日志中不得记录 Cookie、查询字符串、授权头和请求体。在虚拟机及运行浏览器的设备上安装并信任企业 CA。后续步骤将为宿主机和应用内的 Node 配置附加 CA 信任。

## 5. 执行一次初始化并启动

在源码目录和构建上下文之外新建一个归运维用户所有的父目录。如果无法使用 sudo，请由 IT 部门创建。
运行时目录须使用绝对路径，只能包含字母、数字、点、下划线、斜杠和连字符。此时不要创建运行时目录本身。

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

企业 CA 证书包只能包含 PEM 格式的 CA 证书。初始化程序会复制证书包，生成唯一的项目，并将领域配置和各自独立的凭据写入权限为 0700 的目录，环境变量文件的权限为 0600。
严禁用 source 加载环境变量文件、打印渲染后的配置或将凭据复制到工单中。

**每次会话**都要按第 1 节的要求启动干净的 Bash shell。先执行以下安全设置，将 `ROOT` 设为已验证的源码根目录绝对路径，再根据本次部署经独立批准的发布记录，将 `commit` 设为已部署版本的完整提交 SHA。使用记录中的值重复第 3 节的操作，然后重新构建下方的数组。后续会话跳过初始化。

```bash
set +x
set -euo pipefail
umask 077
```

从 `compose.env` 中仅提取生成的 `COMPANY_PROJECT` 值，写入部署记录。每次会话都要依据该独立记录设置 `EXPECTED_PROJECT`。执行 Compose 操作时务必使用该值，包括备份和恢复。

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

仅在首次部署时加入临时管理员覆盖配置。

```bash
"${stack[@]}" -f compose.bootstrap.yaml config --quiet
"${stack[@]}" -f compose.bootstrap.yaml up -d --build
"${stack[@]}" ps
```

预期 `db` 状态为 healthy，`app` 和 `idp` 状态为 running，且仅有两个端口发布到回环地址。等待 HTTPS 服务发现端点返回 200。

## 6. 移交管理权限并授予访问权限

1. 从管理网络打开 `https://sso.example.invalid/admin/master/console/`。按获批的机密信息处理流程，从运行时目录的 `admin.env` 中获取 `workroom-bootstrap` 凭据。
2. 在 `master` 中创建具备所需管理权限的永久实名管理员账户。在独立会话中验证该账户的管理权限，再用该账户删除临时账户。
3. 在不使用临时覆盖配置的情况下重新创建 Keycloak，再次确认实名管理员可正常访问，并按策略停用并处置 `admin.env`。

```bash
"${stack[@]}" up -d --no-deps --force-recreate idp
```

4. 选择企业领域。核实 `pilot-app` 为公共客户端，使用带 PKCE S256 的授权码流程，唯一的重定向地址为 `https://workroom.example.invalid/callback`，唯一的 Web 源为 `https://workroom.example.invalid`。核对时使用站点的实际域名。无需通配符、客户端密钥或服务账户。
5. 在 Users 下创建并启用企业账户，设置用户名并安全交付临时密码。登录时按要求完善个人资料并更改密码。系统没有预置用户，不支持自助注册或使用电子邮件地址登录。
6. 每位用户登录后，通过可信渠道提供 **Your app ID** 中显示的值。项目创建者即项目所有者。所有者在 **Access** 页面的 **Project access** 下输入已核实的用户 ID，选择 **Editor** 或 **Viewer**，然后选择 **Grant access**。

## 7. 验证并记录证据

待 Keycloak 就绪后，在虚拟机上运行以下命令。

```bash
node smoke.mjs "$APP_ORIGIN" "$ISSUER" "$APP_PORT"
```

预期输出为 `HTTPS discovery, login initiation, and authorization form passed.`。此检查会核对端点是否完全匹配，并检查 S256、账户链接、Host 错误时的响应（400）、Origin 缺失或错误时的响应（403）、登录状态保持、重定向以及带 Secure 和 HttpOnly 属性的登录 Cookie。检查到授权表单即停止。

- 在第二台企业设备上验证两个域名的 TLS 均受信任，管理界面及 API 访问和 master 领域登录均被拒绝，且无法远程访问上游服务端口、数据库端口或管理端口。
- 使用独立的浏览器配置文件分别以 A 和 B 身份登录。确认登录后通过完全匹配的回调地址返回，`__Host-workroom_session` Cookie 仅限当前主机且具有 Secure 和 HttpOnly 属性，并确认在应用本地退出登录后刷新页面会被拒绝访问。Keycloak SSO 可能仍然有效。
- 让 A 创建两个项目。B 必须看不到任何一个项目，即使通过直接 URL 也无法访问。授予 B 其中一个项目的 Viewer 权限并验证只能读取。将权限改为 Editor，验证编辑结果能够保存。另一个项目须始终保持私有。
- 选择 **Remove access**，在 B 仍处于活动状态的会话中重试访问已保存的 URL 和执行编辑操作。两项操作都必须失败。恢复 Viewer 权限，验证仅该项目恢复只读访问。
- 记录提交、可信校验和、版本、日期、脱敏后的结果和恢复证据。任何一项失败或证据缺失都**不得放行**。在完成独立的 Tier 3 审查且产品负责人批准生产部署之前，保持预发布环境隔离。

## 8. 日常运维与故障排查

仅执行所需的命令。最后四条命令会停止并重新启动整个服务栈。

```bash
"${stack[@]}" ps
"${stack[@]}" logs --tail 50 app idp db
"${stack[@]}" stop app idp
"${stack[@]}" stop db
"${stack[@]}" start db
# Wait for healthy db before starting the remaining services.
"${stack[@]}" start idp app
```

在私密环境中查看日志，分享前先脱敏。重启后重新执行冒烟检查。
此单虚拟机部署不具备高可用性（HA），也未配置重启策略。每次虚拟机重启后都要检查服务状态。保留名为 `db-data` 的卷。

| 现象 | 检查项 |
| --- | --- |
| 初始化程序拒绝输入 | 检查新路径、父目录权限、规范 URL、端口是否互不相同，以及 PEM 是否仅含 CA 证书。切勿覆盖已有的运行时目录。 |
| 502 或登录超时 | 检查端口绑定、数据库健康状态、IdP 就绪状态、网桥 DNS 和通往 SSO 的防火墙路由。 |
| TLS 或服务发现失败 | 检查证书使用者备用名称（SAN）、完整证书链、时钟、宿主机和浏览器的根证书、CA 覆盖配置，并确认签发者（issuer）地址完全匹配且无重定向。切勿禁用验证。 |
| 400、403 或重定向无效 | 比对 Host、POST 请求的 Origin、转发的 HTTPS 主机名及端口和客户端的精确回调地址。若涉及管理访问，检查 VPN 的 ACL。 |
| 找不到项目 | 确认领域、当前登录用户的用户 ID 和所有者的授权。在 Keycloak 中禁用账户不会自动撤销已有的应用会话。项目所有权无法转让。 |

## 9. 备份、恢复与升级

停用临时管理员后，阻断入站流量并暂停所有管理操作。保持数据库运行。在即将开始备份时，重新执行第 5 节的全部会话设置步骤。使用位于源码目录和运行时目录之外、访问受限的加密挂载存储。根据站点记录，将 `BACKUP_MOUNT` 设为该存储挂载点的绝对路径，将 `EXPECTED_SOURCE` 设为获批的加密存储源，取值须与 findmnt 报告的一致。向 IT 部门确认加密状态，并确认可用空间和权限。仅检查挂载状态无法证明存储已加密。将角色密码哈希和运行时文件视为机密。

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

如果预检失败，保持写入服务运行，并修正输入参数或挂载配置。全程保持挂载存储在线。从执行 `stop` 开始，任何失败都可能导致一个或两个写入服务处于停止状态，因为 Bash 遇错即退出。保持入站访问关闭，隔离不完整的备份，并在新的 shell 中重新执行会话设置。查看 `"${stack[@]}" ps -a` 的输出。如果原数据库健康且可安全恢复运行，执行 `"${stack[@]}" start idp app`，检查两个服务均在运行，并在重新开放入站访问前重复第 7 节的验证。备份成功后也须如此。如果重启或验证失败，保持入站访问关闭，并上报数据库管理员（DBA）和事件负责人。保留存放在其他主机上的加密副本、配套源码、镜像摘要和代理设置。定期测试恢复流程。

1. 使用配备独立存储和私有 DNS 的隔离恢复虚拟机，在原路径恢复配套源码和受保护的运行时目录。保持应用和 IdP 停止。严禁将恢复环境连接到在线业务数据。
2. 使用全新且兼容的 PostgreSQL 17 集群，不执行应用初始化。请 DBA 核对现有的 postgres 凭据与已审查的角色 SQL，并处理两者之间的差异，包括 `pilot_app` 和 `pilot_keycloak`。通过维护数据库使用 `pg_restore --create` 恢复两个归档，保留所有者和授权。验证运行时密码是否匹配。
   **仅限隔离恢复环境。** 角色和应用数据库的转储均不包含维护数据库的 ACL。启动写入服务前，请 DBA 仅在恢复集群上以 postgres 身份执行 `pilot/init-db.sh` 中的以下片段。不得重新运行初始化程序。

   ```sql
   REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
   ```

   在恢复后的集群上执行以下只读检查。结果必须恰好有八行，且每行的 actual 都与 expected 一致。在这四个数据库中，每个角色都只能对自己的数据库拥有 CONNECT 权限。如有任何不符，请停止操作，核查并纠正所有差异（包括继承的授权）后方可继续。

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

3. 在离线状态下，将恢复后的集群挂接到恢复项目的 `db-data` 卷。验证健康状态，跳过初始化并启动配套的服务栈，重复第 7 节的验证，并在执行任何获批的切换之前核实已知记录和成员关系。
4. 升级前，在隔离环境中演练迁移和回滚。使用已部署的提交版本协调各服务进行一致性备份，并保留旧源码树。在新的 shell 中，使用新标签对应的、经独立批准的完整提交 SHA 和纯净归档，重复第 1 节和第 2 节的操作。沿用现有的运行时目录、项目和 CA 选择，在验证过的新源码树中重新构建第 5 节的 stack 数组。跳过初始化。遵循该发布版本专用的迁移说明。数据库初始化仅在存储为空时运行，领域导入会跳过已有领域。
5. 如果检查失败，关闭入站访问并停止写入服务。切回之前，先在隔离环境中恢复升级前相互匹配的数据库、角色、运行时目录和上一版构建产物。对后续写入的数据须明确核对并处理。重新生成文件无法轮换正在使用的密码，也无法迁移签发者（issuer）。

## WR-I18N-001 语言功能上线

Workroom 默认使用英语。通过页眉选择的英语或简体中文会保存在
浏览器本地、仅限当前主机的 `__Host-workroom_language` Cookie 中，有效期为一年
（Secure, HttpOnly, SameSite=Lax, Path=/）。退出登录或切换用户后，该设置仍然保留。
日志中不得记录 Cookie 和 Set-Cookie。无需升级数据库。

执行获批的升级时，遵循上文的备份和变更控制要求。使用
已验证的新源码树，沿用现有的运行时目录、项目和 CA 配置。
在 `deploy/company` 中使用本手册所述的 Bash stack 数组，先运行
`"${stack[@]}" build app`，再运行 `"${stack[@]}" up -d --no-deps --force-recreate idp app`。
保留现有领域和数据库。服务就绪后执行本手册所述的冒烟检查，
并分别用两种语言验证页眉、搜索、看板范围和退出登录功能。

新导入的领域会启用英语和简体中文。对于已有的
Workroom 领域，打开该领域的 **Realm settings → Localization**，启用
国际化，添加 `en` 和 `zh-CN`，将英语设为默认语言并保存。
确认 **Themes → Login theme** 为 `workroom`。用户主动发起登录时，应用会发送
`ui_locales` 作为语言偏好提示。请单独验证登录页面。登录页面的语言由 Keycloak
决定，master 管理控制台的语言则单独配置。
