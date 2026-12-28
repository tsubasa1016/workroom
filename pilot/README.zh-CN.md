# P2-AUTH-001 本地身份验证试点

[English](README.md)

本试点属于 Tier 3，涵盖从前端到后端的完整身份验证流程，仅供一名运维人员在可信的本地开发机上使用。请确保已预装 Node 依赖，且本地已有 `compose.yaml` 中指定的三个固定版本的镜像。所有命令均在 `pilot/` 目录下运行。

## 启动全新的本地环境

```sh
npm test
npm run bootstrap
docker compose -p p2-auth-local up -d --pull never --no-build
curl --retry 30 --retry-connrefused --retry-delay 2 -fsS -o /dev/null \
  http://127.0.0.1:8187/realms/pilot/.well-known/openid-configuration
```

初始化脚本会创建私有目录 `.runtime/`（权限为 0700），其中的环境变量文件权限为 0600。脚本先验证随附的域配置清单，再生成凭据。再次运行时，脚本会检查现有文件的所有者和权限，并保留原文件。请将该目录与对应的数据库卷配套保留。PostgreSQL 仅在数据目录为空时运行 `init-db.sh`。如果初始化中断，请在本地排查，并保留所有含数据的卷。如需重新创建一次性环境，请使用新卷和与之匹配的凭据。

全新安装时，系统先在 `pilot` 数据库中执行原始建表脚本，再在同一数据库中应用 `workroom-upgrade.sql`。Keycloak 会导入新的 `pilot` 域，并选用 Workroom 登录主题。接下来请参阅下文的**为试点用户创建账户并授权**。

## 项目概览与搜索

从工作台点击项目链接或新建项目后，都会打开 `/projects/:id/overview`。“项目概览”是项目的第一个选项卡。原有的项目根链接 `/projects/:id` 仍会打开待办列表，已有的工作项和筛选条件链接路径保持不变。

项目所有者、编辑者和查看者均可查看自己已有权访问的项目的概览。“工作项进度”分别统计项目中当前处于待处理（Open）、进行中（In progress）和已完成（Done）状态的工作项数量。完成百分比为已完成工作项占全部工作项的比例，向下取整。“需要关注”最多列出 10 个已逾期或未分配的未完成工作项，逾期项排在前面。“今天”按 UTC 日期确定。当天的里程碑列在“今天及以后的里程碑（UTC）”（Upcoming）中。过去的里程碑按日期分组，不据此判定完成状态。

项目简介和成员列表默认只读。只有项目所有者能在全部概览内容下方看到**编辑概览**（**Edit overview**）。展开后，可编辑项目简介（最多 2,000 个字符），也可为成员设置可选的项目内显示名称（最多 120 个字符）。简介和每位成员各有独立的表单，成员表单以用户 ID 区分。保存后，重新展开已折叠的编辑区即可查看保存的值。留空并保存即可清除原值。显示名称仅在本项目内有效，撤销成员资格时会一并删除。成员列表包含项目所有者，显示每个人的项目角色和用户 ID，并将当前登录者标为**您**（**You**）。显示名称相同时，可通过用户 ID 区分。项目所有者仍在“访问权限”选项卡中管理权限。

在工作区导航中选择**搜索**（**Search**），即可在 `/search` 按工作项标题搜索所有有权访问的项目。登录后，旧书签 `/?q=...` 会重定向到同源的等效搜索页面。每次搜索只接受一个查询，最多 120 个字符，最多返回 100 条匹配结果。

### 仅应用项目概览迁移

如果数据库已使用 Workroom 架构，请在启动新版应用前应用增量迁移脚本 `overview-upgrade.sql`。全新安装时，`workroom-upgrade.sql` 会创建相同的列。此独立迁移在事务中执行，具有幂等性。它会为项目简介和显示名称添加允许为空的列，并保留现有数据行和授权。

```sh
docker compose -p p2-auth-local stop app &&
docker compose -p p2-auth-local exec -T db \
  psql -X -v ON_ERROR_STOP=1 --username postgres --dbname pilot -f - \
  < overview-upgrade.sql &&
docker compose -p p2-auth-local up -d --pull never --no-build
```

如果数据库尚未引入 Workroom 架构，请按下文步骤完整升级。仅升级项目概览时，无需更改现有 Keycloak 配置。

## 升级现有本地环境

沿用现有的 `p2-auth-local` Compose 项目、运行时目录和数据库卷。确认配套的 Workroom 应用和 SQL 文件均已就位后，在 `pilot/` 下运行以下命令。保持现有数据库服务运行，停止应用并对应用数据库执行迁移。

```sh
docker compose -p p2-auth-local stop app &&
docker compose -p p2-auth-local exec -T db \
  psql -X -v ON_ERROR_STOP=1 --username postgres --dbname pilot -f - \
  < workroom-upgrade.sql
```

仅在 `psql` 成功退出后继续。如果执行失败，请保持应用停止，在本地排查 SQL 错误。迁移在事务中执行，可重复运行。首次初始化脚本仅在卷为空时运行。

```sh
docker compose -p p2-auth-local up -d --pull never --no-build
curl --retry 30 --retry-connrefused --retry-delay 2 -fsS -o /dev/null \
  http://127.0.0.1:8187/realms/pilot/.well-known/openid-configuration
```

按下文**为试点用户创建账户并授权**中的说明，使用运维人员专用的浏览器配置文件登录 [master 管理控制台](http://127.0.0.1:8187/admin/master/console/)。打开 [pilot 域的主题设置](http://127.0.0.1:8187/admin/master/console/#/pilot/realm-settings/themes)，确认当前选中的是 **pilot** 域。在 **Login theme** 下记下当前选项以便回滚，然后选择 **workroom** 并保存。如果已选中 **workroom**，则该域已配置好。如果没有此选项，请先检查更新后的 Keycloak 服务是否已按只读方式挂载主题，再继续操作。此操作仅更改 pilot 域的登录主题，保留现有账户和密码。如需恢复原来的品牌样式，请在同一菜单中选回原值并保存。

使用试点用户独立的浏览器配置文件打开 [Workroom](http://localhost:4327/)，选择**使用 Keycloak 登录**（**Sign in with Keycloak**）。即使浏览器中已有 Keycloak 单点登录（SSO）会话，Workroom 也会要求重新登录 Keycloak。确认 `127.0.0.1:8187` 上的 Keycloak 页面显示蓝绿色的 Workroom 页眉和薄荷绿色的 W 标志，并确认登录后返回 Workroom。

如需在同一浏览器中切换账户，请退出 Workroom，再次选择**使用 Keycloak 登录**（**Sign in with Keycloak**）。如果 Keycloak 在密码页面显示已记住的用户名，请点击该用户名旁的重新开始按钮，返回可编辑的登录表单。输入另一个试点账户的用户名和密码。

## 为试点用户创建账户并授权

请使用运维人员专用的浏览器配置文件访问 [master 管理控制台](http://127.0.0.1:8187/admin/master/console/)。如果使用本地初始化时创建的账户，请在私密环境下使用编辑器，读取 `KC_BOOTSTRAP_ADMIN_PASSWORD` 条目中的密码。该条目位于 `.runtime/idp.env`（或配套运行时目录中的对应文件）。凭据仅限本地保存，切勿让凭据出现在终端输出、聊天或录屏中。

1. 在运维人员的浏览器配置文件中使用 master 域管理员账户登录，打开 [Keycloak 管理控制台中的 pilot 域用户列表](http://127.0.0.1:8187/admin/master/console/#/pilot/users)。确认选中的是 **pilot** 域。选择 **Add user**，输入用户名、名、姓和电子邮箱，创建处于启用状态的用户。域角色和客户端角色的映射均保留默认设置。
2. 在该用户的 **Credentials** 选项卡中选择 **Set password**，输入并确认初始密码，保持 **Temporary** 开启。私下将密码告知用户。Keycloak 会在首次登录时提示用户更换密码。
3. 用户在自己的浏览器配置文件中打开 [Workroom](http://localhost:4327/)，选择**使用 Keycloak 登录**（**Sign in with Keycloak**），输入试点账户的用户名和密码。设置新密码并返回 Workroom 后，将首页上**您的用户 ID**（**Your app ID**）的值发给相应的项目所有者。
4. 项目所有者打开项目，选择**访问权限**（**Access**），在**项目访问权限**（**Project access**）下输入该用户的用户 ID，选择**编辑者**（**Editor**）或**查看者**（**Viewer**），然后选择**授予项目访问权限**（**Grant access**）。**编辑者**（**Editor**）可在该角色的权限范围内查看和编辑项目内容。**查看者**（**Viewer**）仅可查看。项目所有者可在同一页面更改角色或撤销访问权限。用户刷新 Workroom 后，即可按当前权限查看项目。

Workroom 会将每个项目的创建者设为**项目所有者**（**Owner**）。只有该项目的所有者才能授予该项目的编辑者（Editor）或查看者（Viewer）权限。试点用户无法自行获取现有项目的访问权限。Workroom 项目角色不授予任何 Keycloak 管理权限。master 域管理员账户仅用于 Keycloak 管理操作，登录 Workroom 请使用试点账户凭据。

## 仅本人可见的个人资料

工作台和搜索页的导航均提供指向 `/profile` 的链接。该页面使用当前应用会话，设置了 `Cache-Control: no-store`，显示当前登录用户的用户 ID、当前参与的项目及对应角色，以及这些项目中分配给该用户的未完成工作项（最多 10 个）。工作项先按结束日期排序，未设日期的排在最后，再依次按标题和 ID 排序。

如果使用现有数据库，请在启动新版应用前，执行 `profile-upgrade.sql`。请以数据库模式所有者的身份在 `pilot` 数据库中运行该脚本。如果数据库尚未引入 Workroom 架构，请先按上文说明执行 `workroom-upgrade.sql`。个人资料迁移在事务中执行，可安全重跑。脚本会新增三个允许为空的 `varchar(120)` 列，按以下顺序追加到 `pilot.identities` 表末尾： `given_name`、`full_name` 和 `preferred_username`。全新安装时，`schema.sql` 会创建相同的列。现有身份 ID 和会话均予以保留。

登录时请求的权限范围为 `openid profile`。应用仅从验证通过的 ID 令牌中保存以下可选显示字段：`given_name`、`name`（存为 `full_name`）和 `preferred_username`。去除首尾空白后，若值为空、无效或超过 120 个 UTF-16 代码单元，则丢弃该值。每次登录成功都会刷新这三个字段的存储值。如果三个字段均缺失，欢迎语会显示“欢迎，工作区用户”（英文为“Welcome, Workspace user”），个人资料页会显示姓名不可用，并提示用户退出后重新登录。仅当用户名可用时才显示用户名这一行。项目成员的显示名称仍仅在各自项目内有效。Hermes 如另行回填数据，必须同时匹配 pilot 域中的签发者（issuer）和主体（subject）。

## Hermes 验收

如果本地环境正在运行，请先将其停止，因为两套环境使用相同的两个回环端口。验收项目使用独立的数据卷和单独生成的管理员凭据。

```sh
docker compose -p p2-auth-local stop
npm run bootstrap -- --acceptance
PILOT_RUNTIME_DIR=.runtime-acceptance docker compose -p p2-auth-acceptance up -d --pull never --no-build
npm run acceptance -- --throwaway --restart
```

脚本等待 Keycloak 的发现端点和应用就绪后，通过 master 域的管理 API 在 pilot 域中创建两个使用随机密码的测试账户。仅限管理员使用的凭据交换采用 Keycloak 内置的 master 域 `admin-cli`。应用用户各自使用独立的内存 Cookie 存储，通过真实的 Keycloak 登录表单登录，再通过授权码重定向返回应用。脚本检查浏览器绑定、拒绝回调重放、身份的稳定性与相互隔离、拒绝未授权请求和跨站请求伪造（CSRF）请求、项目所有者与成员的权限、搜索结果和筛选条件的可见性、状态更新、在已有会话中撤销权限的效果，以及本地退出登录。脚本还会验证，当成员有权访问第一个项目时，同一所有者的第二个项目对该成员仍不可见。项目概览检查涵盖空项目和已有内容的项目、所有者编辑、拒绝 CSRF 请求、查看者只读权限、成员列表和项目简介的隔离、重复字段，以及旧版搜索和待办列表链接。测试结束后，脚本会尝试删除所创建的 Keycloak 测试账户。发生失败时，脚本会输出预先定义的阶段名称。

指定 `--restart` 时，验收程序会在撤销权限后停止并重新启动整个 `p2-auth-acceptance` Compose 项目，同时保留数据库卷。两个服务均开始响应后，程序会检查两个已有会话中的用户 ID 是否保持不变，项目所有者能否继续通过直接 URL、搜索和已保存的筛选条件访问项目和工作项，以及被撤销权限的成员直接读写时是否仍遭拒绝且看不到工作项结果链接。随后，程序使用全新的 Cookie 存储让该成员重新登录，检查用户 ID 是否不变、访问是否仍遭拒绝。省略 `--restart` 即可在不重启环境的情况下执行验收检查。

验收程序还会检查两名用户在工作台和搜索页上的个性化欢迎语、新用户个人资料页的空状态、私人资料的访问权限、`no-store`、当前项目角色以及已分配工作项的可见性。程序会在角色降级和撤销权限后立即检查个人资料的更新情况，并继续检查已失效的项目、工作项和筛选条件链接，以及直接写入请求是否遭拒绝。从个人资料页退出登录后，程序会检查该页是否要求登录，再沿用该成员的浏览器 Cookie 存储，以项目所有者身份登录，验证所有者的用户 ID、个人资料和项目可见性。

验证完毕后，执行 `PILOT_RUNTIME_DIR=.runtime-acceptance docker compose -p p2-auth-acceptance down -v` 删除一次性数据卷。此操作会删除验收数据库中的内容。

## 安全边界

- 主机端口仅发布到 IPv4 回环地址。Keycloak 和 Node 共享容器网络命名空间，使 OIDC 后端调用与浏览器访问相同的签发者和端口。应用检查 Host 是否为固定值 `localhost:4327`，并对更改数据的请求严格匹配 Origin。Docker 端口转发必须能访问应用的监听端口。数据库不发布端口，使用内部桥接网络，数据库和登录角色分别独立设置。应用表存放在专用的数据库模式中。
- 仅允许通过 HTTP 访问随附域中精确指定的 OIDC 发现、令牌和 JWKS 端点 URL。这些后端请求不接受重定向。授权、令牌和 JWKS 元数据必须与固定的域匹配。已安装的 OIDC 库会校验 state、nonce、PKCE、令牌签发者、受众和 RS256 签名。每次登录尝试的有效期为 5 分钟，与不透明的浏览器 Cookie 绑定，通过一次原子删除操作核销。签发者与主体的组合唯一确定用户身份。电子邮箱和显示名称均不参与身份判定。
- 应用会话有效期为 8 小时，使用随机的不透明 Cookie，并在 PostgreSQL 中保存 SHA-256 摘要。Cookie 设置了 HttpOnly 和 SameSite=Lax，且仅限当前主机。回环地址上的 HTTP 环境使用不带 Secure 属性的 Cookie。所有已登录用户更改数据的请求都必须具有精确匹配的 Origin 和与会话绑定的 CSRF 令牌。匿名登录表单严格匹配 Origin，回调使用与浏览器绑定的一次性登录尝试记录。此环境以本机用户、浏览器扩展、其他 localhost 服务及具有 Docker 访问权限的各方均可信为前提。
- 每次数据请求都会从 PostgreSQL 核查成员资格。直接读写项目时，系统先获取与撤销权限操作相同的项目行锁，再检查成员资格。搜索在 SQL 语句级别检查成员资格。撤销权限的事务提交后才发起的请求，即使沿用已有应用会话，也不再有权访问。已送达的页面和正在处理的响应中仍可能包含撤销权限前的结果。
- **退出登录**（**Sign out**）会删除当前应用会话。Keycloak SSO 会话和浏览器中的其他应用会话仍然有效。如需结束 Keycloak SSO，请在同一浏览器中通过 [pilot 账户控制台](http://127.0.0.1:8187/realms/pilot/account/) 退出 pilot 域。本应用未集成前通道或后通道注销功能。在 Keycloak 中退出登录、停用账户或重置密码均不会自动删除已有的应用会话。撤销项目访问权限独立生效，不受 Keycloak SSO 影响。
- 试点仅支持 HTTP、单个组织、基本的标题搜索、由项目所有者创建的状态筛选条件，以及手动创建 Keycloak 账户。本试点不涵盖多组织支持、可扩展角色、附件、审计历史、通知和高级搜索。不支持部署到生产环境或对公网开放。

## 审核状态

Docker 验收、Tier 3 独立审核和产品负责人（Product Owner）审批均待完成。按用量计费的审核尚未获批。

## WR-I18N-001 · 英语与简体中文

页眉中的语言按钮向 `/language` 提交经 URL 编码的 POST 请求，服务端会校验 Origin。请求必须且只能包含一个 `language`（`en` 或 `zh-CN`）和一个 `returnTo`。服务端通过 303 重定向返回允许列表中的 Workroom 只读页面。搜索页允许一个 `q` 参数，看板允许一个 `sprint` 参数。身份验证和写入操作的 URL 均不在允许范围内。字段无效时返回 400，Origin 缺失或来自其他源时返回 403。切换语言会重新加载页面，请先保存尚未提交的表单修改。

浏览器会保留语言偏好一年，登录、退出登录以及在共享浏览器上切换账户时均会沿用该偏好。清除 `pilot_language` 或选择英语即可重置。偏好设置缺失、重复或不受支持时，默认使用英语。该 Cookie 仅限当前主机，属性为 Path=/、HttpOnly 和 SameSite=Lax。公司模式使用带 Secure 属性的 `__Host-workroom_language`。切勿将 Cookie 和 Set-Cookie 写入日志。语言偏好不传递身份信息，也不授予任何权限。渲染时，`i18n.js` 中的请求上下文负责翻译静态界面文案。用户数据仍须单独转义，表单值、标识符和 URL 均应保持不变。

用户主动登录时，应用会将所选语言作为 `ui_locales` 提示发送给 Keycloak。首次导入会启用英语（默认）和简体中文。对于已有的 pilot 域，请选择 **pilot → Realm settings → Localization**，启用国际化，添加 `en` 和 `zh-CN`，将英语设为默认语言并保存。在 **Themes** 下选择 `workroom` 登录主题。启动时的导入操作会跳过已有的域。Keycloak 自行确定所用语言，独立的管理控制台另有语言设置。

在 `pilot/` 下执行已获批准的本地发布操作时，请保留现有运行时目录和数据库。为使新的源码挂载、共享网络命名空间和主题缓存生效，请同时重新创建两个服务。运行 `docker compose -p p2-auth-local up -d --pull never --no-build --force-recreate idp app`。分别在欢迎界面、登录后和退出登录后检查两种语言。在独立的一次性环境中运行上文的 Hermes 验收命令。

### WR-ZH-002 / WR-ZH-004 · 简体中文文案指南

WR-ZH-004 审核了公司版和演示版共用的服务端渲染（SSR）路由、翻译词条、动态标签和无障碍名称，范围涵盖首页、账户帮助、错误提示、导航、工作台、个人资料、搜索、项目视图、已保存的筛选条件和工作项详情。两个版本中由 Workroom 维护的 Keycloak 标题一致（Workroom / 登录 Workroom）。已存储的内容（包括演示数据）、运维人员使用的命令行工具输出和 Keycloak 上游提供的界面均不纳入翻译词典。400 使用通用提示，403 表明请求因安全原因被拒绝，404 不透露资源是否存在。

| 英文 | 中国大陆简体中文 | 用法 |
| --- | --- | --- |
| Dashboard / Workroom dashboard | 工作台 / 我的工作台 | 全局导航使用“工作台”。登录后，用户在可打开和创建项目的页面上看到的主标题和页面标题均使用“我的工作台”。 |
| Issue | 工作项 | 搜索和创建时使用“工作项标题”，表示依赖关系时使用“前置工作项”和“后续工作项”。 |
| Backlog / Board | 待办列表 / 看板 | 每个排序按钮都应有完整的无障碍名称，例如「将“标题”上移」。 |
| To top | 移至列表顶部 | 无障碍名称使用「将“{title}”移至待办列表顶部」。此操作只移动一次，后续移动仍可改变该工作项的位置。 |
| Epic / Sprint | 工作项分组 / 迭代 | 将不同专业领域的相关工作项归为一组。未选择分组或迭代时，分别使用“未分组”和“未安排迭代”。 |
| Sprint scope / Shared filters | 按迭代筛选 / 共享筛选条件 | 看板按迭代筛选。已保存的视图显示本项目中当前符合某一状态的工作项。 |
| Overview / Gantt / Rank | 项目概览 / 甘特图 / 待办列表顺序 | 顺序指工作项在待办列表中的位置，在筛选后的卡片上显示时含义也相同。 |
| App ID / Project display label | 用户 ID / 该成员在本项目中的显示名称 | 用户 ID 用于跨项目识别用户，显示名称仅用于标识该成员在某个项目中的身份。 |
| Grant access / Save role / Remove access | 授予项目访问权限 / 保存项目角色 / 撤销项目访问权限 | 这些操作管理项目成员资格。账户由 Keycloak 管理。 |
| Removing access will unassign all work items assigned to this member in this project. | 撤销权限后，本项目中分配给该成员的所有工作项都将变为未分配。 | 仅在“撤销项目访问权限”（Remove access）旁显示此提示。保存角色时保留工作项分配。 |
| Predecessor → Successor | 前置工作项 → 后续工作项 | 后续工作项依赖前置工作项。 |
| Reopen / Complete subtask | 标为未完成 / 标为已完成 | 切换子任务的布尔值，与工作项状态相互独立。 |
| Name | 姓名 / 项目名称 / 筛选条件名称 / 里程碑名称 | 字段标签应明确指明对应的人或对象。“成员显示名称”仅适用于特定项目中的某位成员。 |
| Assignee / Unassigned | 负责人 / 未分配 | 个人资料页最多列出 10 个分配给当前登录用户的未完成工作项。 |
| Schedule / Milestone | 排期 / 里程碑 | 按 UTC 日期分组，当天的里程碑列入即将到来的里程碑列表。仅凭日期已过无法判断是否已完成。“已完成 50%”按已完成工作项的数量计算。 |
| Realm | 域 | 原样保留 `pilot` 等标识符。 |

静态文案统一放在 `i18n.js` 中。如果中文需要根据具体语境细分表达，可使用 `t` 的第二个参数保留原有英文标签。两种语言都应使用完整的消息，并确保命名占位符一致。在 `ui.js` 中，将未经处理的纯文本传给 `message`，由它对结果转义一次。对于由界面代码构建、内容和属性均已转义的单个元素，使用 `inline`。切勿将 HTML 放入翻译词典，也不要将已存储的文本用作翻译键进行查找。两种语言都要使用与词条相似的名称、中文文本、引号和标记字符进行测试。除可见文本外，还要检查无障碍名称、提交值和链接。
