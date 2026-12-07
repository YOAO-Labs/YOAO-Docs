---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-07
---

# Identity 私有运行协议

协议对象只接受声明的 wire 字段名：版本字段固定为 `schema`，内部字段名 `protocol` 一律拒绝（opaque 偏好值内部除外）。

## 部署模式与签发根密钥

- **默认内嵌**：API 进程内调用同一 Identity owner 执行 JWT / API key 准入、会话签发和账户命令；公开路由仍为 `/api/v1/auth/`、`/api/v1/me/api-keys` 和 `/api/v1/users`。
- **隔离签发器**：在身份叠加启用 `--profile identity-issuer`，API 配置 `IDENTITY_URL=http://identity-issuer:8170` 和独立控制 `IDENTITY_TOKEN`。此时仅 `identity-issuer` 读取 `IDENTITY_RUNTIME_SIGNING_SECRET_FILE`、Identity 专用 LOGIN 与登录计数 Redis；不得共享给 API、邮件 sender 或 Notifications publisher。显式 issuer 出错返回 `503`，不回退本地。
- **密钥隔离**：`SECRET_KEY` 仅用于 API 媒体 URL 与其他应用签名；内嵌模式未配独立根密钥时默认从 `SECRET_KEY` 按 `aap-identity/v1` 派生。`IDENTITY_EMBEDDED_SIGNING_SECRET(_FILE)`（二选一）支持保留原 issuer 根密钥迁回 API；远端档禁止配置内嵌签发根。

历史验收记录见 [Identity 验收索引](/dev/concepts/module-deployment#identity-整模块独立装配)；测试夹具、角色审计与 CLI 专用能力见 [Identity 运维数据能力](./identity-operator-data)。

## 私有端点速览

| 接口 | 用途 |
| --- | --- |
| `GET /health` / `GET /ready` | 进程存活 / 核对原生策略与已配置能力的精确函数权限 |
| `POST /v1/identity/authenticate` | JWT / API key 准入，返回 `aap-identity/v1` 主体 |
| `POST /v1/identity/actor-context` | 准入后读取当前主体基础资料事实 |
| `POST /v1/identity/actor-status` | 已准入账号的最小活动状态读取 |
| `POST /v1/identity/api-keys/execute` | API key 列表、创建、修改、轮换与撤销 |
| `POST /v1/identity/sessions/execute` | 登录、刷新、登出与全端登出 |
| `POST /v1/identity/accounts/execute` | 个人资料、改名、偏好、心跳、改密与头像引用 |
| `POST /v1/identity/presence/mark-inactive` | 按固定 cutoff 批量标记离线 |
| `POST /v1/identity/groups/execute` | 分组目录、查询与指派预览 / 执行 |
| `POST /v1/identity/invitations/execute` | 邀请管理、批量操作、注册、接受与耐久邮件意图 |
| `POST /v1/identity/directory/execute` | 用户目录列表、查询、统计与导出 |
| `POST /v1/identity/briefs/execute` | 内部批量 `UserBrief` 富化 |
| `POST /v1/identity/admin-passwords/execute` | 管理员临时密码重置 |
| `POST /v1/identity/platform-roles/execute` | 平台角色预览与变更 |
| `POST /v1/identity/suspensions/execute` | 管理员停用与恢复账号 |
| `POST /v1/identity/deletions/execute` | 管理员删除账号与可选任务转交 |
| `POST /v1/identity/offboarding/execute` | 离职预览与提交、任务职责交接 |
| `POST /v1/identity/deactivation/{execute,process-due}` | 自助注销申请 / 撤销与到期分页处理 |
| `POST /v1/identity/recovery/{execute,registration-status}` | 开放注册、密码重置、验证邮件与有效注册开关读取 |

### 通用约束

- 所有私有端点要求控制 Bearer（`IDENTITY_TOKEN`）；用户凭据放在请求 JSON 的 `token` 中，注册 / 邀请证明放 `payload`。
- 写命令调用方须先固定 `operation_id`（UUID）。写入、业务审计与冻结回执同事务提交；相同 `operation_id` + 相同规范输入可在丢响应 / 重启后重放，换输入或换主体返回 `409 operation_conflict`。
- 重放始终重新检查当前有效凭据与角色范围，不重复变更或重复写审计；公开 HTTP 不自动重发。
- 所有专职 LOGIN 均无私表 / 列 / 序列 / DDL / TEMP 或角色成员权限；缺少能力或响应错配返回 `503`，不回退 ORM。精确授权分节见 [`infra/docker/identity-grants.sql`](https://github.com/YOAO-Labs/YOAO/blob/dev/infra/docker/identity-grants.sql)。

## 限权准入与账号活动状态

- 可选 `IDENTITY_ADMISSION_TOKEN(_FILE)`（须与通用控制 token 不同）仅允许调用 `/authenticate` 与 `/actor-status`；Notifications 仅持此凭据，不持签名密钥或数据库凭据。
- `POST /v1/identity/actor-status` 请求为 `{"schema":"aap-identity-actor-status/v1","actor_id":"<uuid>"}`，返回 `data.actor`（`null` 或 `{actor_id,is_active}`），不校验 JWT、不比较 role、不加锁。
- 仅该端点使用可选 `IDENTITY_ACTOR_STATUS_DATABASE_URL(_FILE)` 与 `read_actor_facts(uuid)`（授权：`identity-grants.sql -v grant_actor_status=1`）；未配置返回 `503`，非法请求 `400`，坏 bearer `401`。

## 认证后的主体上下文

- `POST /v1/identity/actor-context` 使用 `aap-identity-actor/v1`，请求仅含 `schema`、`actor_id`、`admitted_role`；返回 `{id,name,email,role,is_active:true,weekly_target_default}`（无密码 / 凭据 / 偏好 / 头像）。
- `credential_invalid`（账号缺失、停用或 role 不匹配）由 API 映射为 `401` + Bearer challenge；owner 不可用或绑定不符映射为 `503`。
- 底层 `yoao_identity_v1.read_actor_context(uuid,text)` 复用 AUTH LOGIN，无锁无审计；内嵌借用调用方事务（遵循 `autoflush`/`no_autoflush`），专用 AUTH binding 自持有界只读事务。详见 [ADR-0130](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0130-identity-post-admission-actor-context.md)。

## 调用方事务内的账号事实锁

内部 PostgreSQL 能力（无 HTTP RPC），调用方在自身事务内取锁并完成业务写入。

- 协议：`aap-identity-account-locks/v1`，参数 `account_ids`、`mode: share|update|key_share`、严格 boolean `nowait`；Native 按排序去重 UUID 锁定，返回现存账号的 `{id,name,email,role,is_active}`（不过滤停用 / 历史 role）。
- 函数（Migration 0251，`yoao_identity_v1`）：`lock_accounts_share(uuid[],boolean)`、`lock_accounts_update(uuid[],boolean)`、`lock_accounts_key_share(uuid[],boolean)`。仅授予必要 owner/workflow LOGIN，不提交 / 不回滚 / 不捕获 SQLSTATE。
- 锁序固定为 **账号 → Project → membership → resource**。错误映射保留调用方原语义：单账号竞争 `account_busy`，联合 guard `project_busy`，`UserLifecycleService.lock_accounts` 遇 DBAPIError 显式回滚并返回 409 `账号正在更新，请刷新后重试`；跨帧 worker 每帧重锁，忙碌映射 `permission_changed`。详见 [ADR-0131](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0131-identity-transactional-account-locks.md)。

## Identity 运维数据入口

- <span id="门控-e2e-夹具" aria-hidden="true"></span>[门控 E2E 夹具](./identity-operator-data#门控-e2e-夹具)：由独立 owner 进程准备与清理，不给普通 API 增权。
- <span id="截图夹具的账号与偏好" aria-hidden="true"></span>原截图夹具已退役（仅存[历史参考](https://github.com/YOAO-Labs/YOAO/blob/5f2da55125d9ce647e07ee5351b5f6ee71153a7f/docs-site/api/guides/identity-runtime.md?plain=1#L105-L119)）；现行流程见[按需截图与录屏](/dev/how-to/update-screenshots)。
- <span id="历史角色审计关系" aria-hidden="true"></span>[历史角色审计关系](./identity-operator-data#历史角色审计关系) · <span id="运维账号选择" aria-hidden="true"></span>[运维账号选择](./identity-operator-data#运维账号选择) · <span id="运维账号-provisioning" aria-hidden="true"></span>[运维账号 provisioning](./identity-operator-data#运维账号-provisioning)

## API key 请求

协议 `aap-identity-keys/v1`，请求固定 `{schema,operation,operation_id,token,payload}`：

| operation | payload | 成功 `data` |
| --- | --- | --- |
| `list_api_keys` | `{}` | `items`（含已撤销，按创建时间与 UUID 倒序） |
| `create_api_key` | `name`（1–60）、`scopes`、可空 `expires_in_days`（1–3650，null 永久） | `key` + `plaintext` |
| `update_api_key` | `key_id`、`patch`（省略不变，`expires_in_days: null` 清有效期） | `key` |
| `rotate_api_key` | `key_id` | `key` + `plaintext` |
| `revoke_api_key` | `key_id` | `key_id`、`revoked: true` |

- `key` 元数据仅含 `id/name/key_prefix/scopes/expires_at/last_used_at/revoked_at/created_at`（无 hash）；主体代次为精确有符号 64 位整数（跨语言消费不得用会舍入的 `Number`）。
- 已过期未撤销的 key 可管理；已撤销或其他 owner 返回 `key_not_found`。附加失败码：`key_busy`、`operation_conflict`。
- 明文按冻结算法派生，仅存 bcrypt hash，回执不存明文；更换签发 secret 后既有 key 仍按原 hash 认证，旧签发回执因派生标识不符冲突。轮换自身后须用账号其他有效凭据重放。
- 认证成功同事务更新独立最近使用记录，并发导出与认证可共用同一把 key。授权分节：`grant_auth`、`grant_keys`、`grant_sessions`；详见 [ADR-0116](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0116-independent-identity-key-commands.md)。

## 核心会话请求

协议 `aap-identity-sessions/v1`，请求固定 `{schema,operation,operation_id,token,payload,audit_context,user_agent}`（`audit_context` 含 `method/path/ip/request_id`）：

| operation | token | payload |
| --- | --- | --- |
| `login` | `null` | `email`、`password`、`captcha_verified`（仅受信任边缘提交）、`client_ip` |
| `refresh` | 当前 JWT（允许 7 天宽限内过期） | `{}` |
| `logout` | 当前有效 JWT | `{}` |
| `logout_all` | 当前有效 JWT 或 API key | `{}` |

- 登录顺序：密码校验 → 账号启用 → 邮箱验证 gate；失败计数使用独立 Redis 身份（仅限 `login_failed:*` 的 `GET/INCRBY/EXPIRE/DEL`），Redis 故障放行。
- 签发声明固定为 `sub/role/exp/jti/gen/iss`（`jti=operation_id`，`gen` 为精确 64 位整数）；原始 JWT 不入回执。`refresh` 不撤销旧 JWT，`logout_all` 仅推进 JWT 代次，API key 保持有效。
- 失败信封 `{code,failed_count}`：附加码含 `invalid_credentials`、`captcha_required`、`email_not_verified`、`invalid_token`、`malformed_token`、`account_busy`（409）、`credential_busy`（503）、`operation_conflict`。错误密码 / 停用 / 未验证登录仍提交业务审计。
- 跨语言字节稳定性：HS256 key 为 `HMAC-SHA256(secret, issuer)` 小写 hex UTF-8，payload 键顺序固定 `sub,role,exp,jti,gen,iss`，Base64URL 无填充；会话派生域 `aap-identity-sessions/v1`，测试向量见 `apps/identity/tests/fixtures/session_vectors.json`。详见 [ADR-0117](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0117-independent-identity-session-commands.md)。

## 自助账户命令

协议 `aap-identity-accounts/v1`，请求固定 `{schema,operation,operation_id,token,audit_context,payload}`：

| operation | payload 与语义 |
| --- | --- |
| `read_self_account` | `{}`；返回 `UserOut` 投影（含原始偏好与头像引用） |
| `update_name` | `name`（1–100，trim 非空）；no-op 不重复审计 |
| `get_preferences` | `{}`；返回归一化偏好，保留 opaque 工作区 / 快捷键 |
| `patch_preferences` | `patch` 对象；深合并、原子 map、revision CAS，等最新行合并 |
| `heartbeat` | `{}`；以数据库时间更新在线状态，不建回执 |
| `change_password` | `old_password`、`new_password`；清管理员重置标记，不推进 JWT 代次或撤 API key |
| `set_avatar_ref` | `avatar_ref`、`kind`、`bytes`；仅实际替换返回非空 `previous_avatar_ref` |

- 成功 `data` 固定 `{account,preferences,previous_avatar_ref,changed}`；失败 `error: {code,status_code,detail}`，`policy_rejected` 保留 400/409/422 且不回显密码。
- 所有者在同一连接内锁 User → 校验凭据 → SQL 锁外跑 bcrypt/策略 → 重检提交。账户 LOGIN 仅含 `account_policy`、`prepare_account_command`、`apply_account_command`。
- 离线扫描 `POST /v1/identity/presence/mark-inactive`（`aap-identity-presence/v1`）传带时区 `cutoff`，保留 `online AND (last_seen_at IS NULL OR last_seen_at < cutoff)`，专用 LOGIN 仅含 `mark_inactive_accounts_offline`。详见 [ADR-0118](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0118-independent-identity-account-commands.md)。

## 分组目录与指派

协议 `aap-identity-groups/v1`，请求 `{schema,operation,operation_id,token,payload}`：

| operation | payload | data |
| --- | --- | --- |
| `list_groups` / `query_groups` | `{}` / `limit 1–500, cursor?, include_total?, search?` | `{items}` / `{items,next_cursor,has_more,total}` |
| `create_group` / `update_group` | `name`（1–100）、`description?`（≤500） | `{group}`（create ID = `operation_id`） |
| `delete_group` | `group_id` | `{group_id,deleted:true}` |
| `preview_group_assignments` / `apply_group_assignments` | 1–500 个 `user_ids`、可空 `group_id` | 既有批量预览 / 响应 DTO（保留顺序与重复项） |
| `assign_user_group` | `user_id`、可空 `group_id` | `{account}`（目标须启用） |

- `GroupRecord` 为 `{id,name,description,member_count,created_at}`，`member_count` 仅计启用账号。空白名 `400`，重名 `409`。
- 权限：超管与项目管理员均可管理全局目录；项目管理员仅可指派自己、所属项目成员或任意启用 employee（批量兼容所属项目停用成员），范围外目标统一返回 `404`。
- 锁序：目标 Group → actor/target User（改名 / 删除按 UUID 预锁受影响 User）；项目范围由 Workspace `lock_group_assignment_scope(uuid,uuid[],boolean)` 投影。
- 审计固定 5 事件：`group.{create,update,delete}`、`user.group_change`、`user.bulk_group_assign`。配置 `IDENTITY_GROUP_DATABASE_URL(_FILE)`（Compose：`IDENTITY_RUNTIME_GROUP_DATABASE_URL_FILE`）；GROUP LOGIN 仅含 `group_policy()`、`execute_group_command(jsonb)`。详见 [ADR-0120](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0120-independent-identity-group-catalog-and-assignment.md)。

## 邀请生命周期与 MailV2

13 项操作统一走 `POST /v1/identity/invitations/execute`（`aap-identity-invitations/v1`）：

| 操作组 | operations | 关键规则 |
| --- | --- | --- |
| 创建与批量 | `create_invitation`、`preview_invitation_batch`、`apply_invitation_batch` | 批量 ≤500 项；preview 完整回滚不返 token；apply 逐成功项 savepoint 提交。每日配额默认 30（1–1000），TTL 默认 7 天（1–90）；create 令同邮箱未接受旧邀请过期 |
| 查询与导出 | `list_invitations`、`query_invitations`、`invitation_stats`、`export_invitations` | 项目管理员仅看自己邀请且禁用 `scope=all`；分页 ≤500；状态按 accepted→revoked→expired→pending 协调 |
| 生命周期 | `revoke_invitation`、`resend_invitation`、`send_invitation_email` | accepted 不可撤销 / 重发；`resend` 轮换 token 不发信；`send_invitation_email` 写 durable 意图不换 token |
| 匿名与加入 | `resolve_invitation`、`register_invitation`、`accept_invitation` | 匿名 `token=null`，proof 在 `payload.invitation_token`；无效 `404`，已用 / 撤销 / 过期 / 签发人或项目失效 `410`；`accept` 须同邮箱且不改平台角色 |

- 角色矩阵：项目管理员仅可邀 `employee`/`viewer`；仅超管可邀管理员角色；项目角色仅限 `annotator`/`reviewer`/`viewer`（平台 `viewer` 仅可持 `viewer`，管理员不可持项目成员行）。
- 锁序：参与 User（按 UUID）→ email advisory lock `hashtextextended(email,0)` → Project → Invitation / ProjectMember；bcrypt / JWT / 加密均在 SQL 锁外执行。
- 数据库能力（Migration 0242，`yoao_identity_invitations_v1`）：`yoao_identity_invitation_client` 仅含 `invitation_policy()`、`prepare_invitation_command(jsonb)`、`apply_invitation_command(jsonb)`；可选 `IDENTITY_INVITATION_DATABASE_URL(_FILE)`。
- **邀请邮件与 MailV2**：`POST /api/v1/invitations/{id}/send-email` 短轮询 `mail_status=pending|sent|failed`（`IDENTITY_INVITATION_MAIL_TIMEOUT_SECONDS` 默认 60s，上限 120s），超时返回 `502` 但意图保留。MailV2（`aap-identity-mail-native/v2`，`yoao_identity_mail_v2_client` 4 函数 `mail_policy/claim_mail/renew_mail/finish_mail`）统一处理 reset / verification / invitation 三类目的，绝不混入 V1 recovery schema。链接默认基址 `IDENTITY_INVITATION_FRONTEND_BASE_URL=http://localhost:5173`（系统 `frontend_base_url` 优先）。详见 [ADR-0122](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0122-independent-identity-invitations-and-mail-v2.md)。

## 用户目录读取

覆盖 `GET /api/v1/users`、`/users/query`、`/users/stats`、`/users/export`（`aap-identity-directory/v1`）：

| operation | 核心参数与返回 |
| --- | --- |
| `list_users` | `role?`、`status=active\|inactive\|all`、`project_id?` → `{users}`（按 `created_at DESC`） |
| `query_users` | `limit 1–500`、`cursor?`、`include_total?`、filters、`search`（≤255，ILIKE）、`group_id?` → `{items,next_cursor,has_more,total}`，项带 `is_managed`/`is_lifecycle_managed` |
| `user_stats` | 同 query filters → `{total,online,weekly_active}`（7 天含等号，同 SQL 快照） |
| `export_users` | 同 filters + `format=csv\|json` → 冻结 8 列（`id/email/name/role/group_name/group_id/status/created_at`）+ 唯一 `user.export` 审计与回执 |

- **范围不可合并**：
  - `list_users`：项目管理员仅 `role=employee AND status=active` 时可见全局活跃 employee，否则仅 self + 自有项目成员（忽略 `project_id`）。
  - `query/stats/export`：无 `project_id` 时项目管理员看 self + 自有项目成员 + 全部活跃 employee + 全部活跃 super_admin；有 `project_id` 时仅取（self + 自有项目成员）与目标项目成员交集。
- 非法 / 旧平台角色返回业务 `400 非法平台角色: {role}`。用户记录保留 21 字段（`preferences` opaque JSON，跨语言注意宽整数精度）；`is_lifecycle_managed` 要求派生项目（owned/membership/batch/task/lock）均受当前 actor 管理。
- 数据库能力（Migration 0243，`yoao_identity_directory_v1`）：`yoao_identity_directory_client` 仅含 `directory_policy()`、`execute_directory_command(jsonb)`；通过 Workspace/Labeling 窄投影读取成员范围，经 `IDENTITY_DIRECTORY_DATABASE_URL(_FILE)`（Compose：`IDENTITY_RUNTIME_DIRECTORY_DATABASE_URL_FILE`）启用。详见 [ADR-0123](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0123-independent-identity-directory-reads.md)。

## 内部批量 UserBrief 读取 {#identity-user-briefs}

抽取 API 内部富化 helper `resolve_briefs` / `resolve_briefs_with_project_role`（非公开查询端点，调用方须先完成业务授权）。

- 协议：`aap-identity-briefs/v1`，操作 `get_user_briefs({user_ids})` 与 `get_project_user_briefs({project_id,user_ids})`；无 actor / token / 审计，仅控制 Bearer 鉴权。空数组本地返回 `{}`，不设 ID 数量或字节上限。
- 输出 `UserBrief` 精确为 `{id,name,email,role,avatar_initial,avatar_ref}`，按 canonical UUID 排序、去重、含停用 / 历史 role 用户、缺失用户不合成。项目角色取 Workspace 非空 membership role，缺失回退 `User.role`；`avatar_initial = (name or email or "?").strip()[:1].upper() or "?"`。
- 数据库能力：`yoao_identity_briefs_v1`（`yoao_identity_briefs_client` 仅含 `briefs_policy()`、`execute_briefs_command(jsonb)`），Workspace 仅暴露 `identity_brief_project_roles(project_id,user_ids)`。配置 `IDENTITY_BRIEFS_DATABASE_URL(_FILE)`（Compose：`IDENTITY_RUNTIME_BRIEFS_DATABASE_URL_FILE`）。
- 已接入消费者：`projects.list_members`（将全局 role 填 `platform_role`）与 Project owner 展示（`owner_name`/`owner_avatar_ref`）。详见 [ADR-0129](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0129-identity-batched-user-brief-reads.md)。

## 管理员临时密码重置

对应 `POST /api/v1/users/{user_id}/admin-reset-password`（每分钟 3 次限流），协议 `aap-identity-admin-passwords/v1`（`admin_reset_password`）：

- 临时密码为 16 位 ASCII（`A-Z`、`a-z`、`0-9`、`!@#$%^&*?`，四类各至少 1 位），明文绝不落日志、回执或审计；成功返回 `{temp_password, message: "请通过安全渠道告知用户首次登录后立即修改密码", target_email}`。
- 效果：bcrypt-12 覆写密码、置 `password_admin_reset_at`、推进 `credential_generation`（踢出旧 JWT，保留 API key）、写 `user.admin_reset_password` 审计与加密回执（Fernet 密钥 `IDENTITY_ADMIN_PASSWORD_RECEIPT_KEY(_FILE)` 或派生）。
- 锁序：actor/target User（按 UUID）→ Workspace 范围锁（项目管理员仅可重置下级且在管项目成员）。失败码：`invalid_request`（400）、`self_reset`（400）、`manager_required`/`role_forbidden`/`target_out_of_scope`（403）、`target_not_found`（404）、`account_busy`/`operation_conflict`（409）、`unavailable`（503）。
- 数据库能力：`yoao_identity_admin_passwords_v1`（`yoao_identity_admin_password_client` 2 函数），配置 `IDENTITY_ADMIN_PASSWORD_DATABASE_URL(_FILE)`。详见 [ADR-0124](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0124-independent-identity-admin-password-reset.md)。

## 平台角色预览与变更

对应 `GET /api/v1/users/{user_id}/role-change-preview` 与 `PATCH /api/v1/users/{user_id}/role`（`aap-identity-platform-roles/v1`）：

- 仅活跃超级管理员可执行，禁止修改自身（`self_role_change` 400）及赋予未知 / 旧角色（`invalid_platform_role` 400）。
- **两项阻断器**（任一存在时变更返回 `409`）：降级 `project_admin`/`super_admin` 仍拥有项目（`owned_projects_block_demotion`）；升级为管理员仍持有项目成员关系（`memberships_block_promotion`）。降级为 `viewer` 时自动清理非 `viewer` 项目成员角色并按 Workspace 交接任务，写 `user.role_change` 审计。
- 数据库能力：`yoao_identity_platform_roles_v1`（`yoao_identity_platform_role_client` 2 函数），Workspace/Labeling 提供窄预览与交接函数。配置 `IDENTITY_PLATFORM_ROLE_DATABASE_URL(_FILE)`。详见 [ADR-0125](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0125-independent-identity-platform-roles.md)。

## 管理员停用与恢复账号

对应 `POST /api/v1/users/{user_id}/deactivate` 与 `/reactivate`（`aap-identity-suspensions/v1`）：

- `deactivate`：支持原因说明，写 `disabled_kind=admin`、`is_active=false`、推进 JWT 代次并立即撤销活跃任务锁 / 交接进行中批次职责（经 Workspace/Labeling 窄能力），写 `user.deactivate` 审计。禁止停用自己、同级或上级、最后一名活跃超管、仍有未转移自有项目的管理员。
- `reactivate`：恢复启用状态并清空停用元数据（不恢复已释放的任务锁或历史 JWT），写 `user.reactivate` 审计。自助注销已完成的 `deactivation` 终态账号不可直接管理员恢复。
- 数据库能力：`yoao_identity_suspensions_v1`（`yoao_identity_suspension_client` 2 函数），配置 `IDENTITY_SUSPENSION_DATABASE_URL(_FILE)`。详见 [ADR-0126](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0126-independent-identity-account-suspension.md)。

## 管理员删除账号

对应 `DELETE /api/v1/users/{user_id}`（含可选任务转交 `transfer_to_user_id`），协议 `aap-identity-deletions/v1`：

- 仅允许活跃管理员按权限范围删除下级账号；禁止删除自己、同级 / 上级、最后一名活跃超管、仍拥有项目的账号（须先转移项目负责人），以及受学习 / 标注 / 评估等长期保留引用阻断的账号（返回 `409`）。
- 删除前通过 Workspace/Labeling 窄能力可选转交进行中任务、释放编辑锁，清理用户 API key、通知偏好等从属数据，写 `user.delete` 审计与冻结回执（无 live User FK）。
- 数据库能力：`yoao_identity_deletions_v1`（`yoao_identity_deletion_client` 2 函数），配置 `IDENTITY_DELETION_DATABASE_URL(_FILE)`。详见 [ADR-0127](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0127-independent-identity-account-deletion.md)。

## 离职交接与自助注销

- **离职交接**（`POST /v1/identity/offboarding/execute`，`aap-identity-offboarding/v1`）：覆盖离职影响预览与提交（账号停用 + 任务 / 批次职责转交 + 项目所有权校验），同事务提交 Workspace/Labeling 交接、Identity 停用、审计与回执。专用 LOGIN `yoao_identity_offboarding_client`，配置 `IDENTITY_OFFBOARDING_DATABASE_URL(_FILE)`。详见 [ADR-0128](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0128-independent-identity-offboarding.md)。
- **自助注销**（`POST /v1/identity/deactivation/{execute,process-due}`，`aap-identity-deactivation/v1`）：支持用户发起带冷静期的注销申请与冷静期内撤销；`process-due` 由后台分页执行已到期注销，并通过 durable outbox 投递两类注销通知事件。专用 LOGIN `yoao_identity_deactivation_client`，配置 `IDENTITY_DEACTIVATION_DATABASE_URL(_FILE)`。详见 [ADR-0121](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0121-independent-identity-self-deactivation.md)。

## 开放注册与账号恢复

对应 `/api/v1/auth/{register,forgot-password,reset-password,resend-verification,verify-email}`（`aap-identity-recovery/v1`）：

- 所有者在同一连接内持 User 与挑战行锁、跑 bcrypt，再重检提交账号、挑战、邮件意图、审计与回执。密码重置清除管理员重置标记并推进 JWT 代次（保留 API key）。
- 挑战表仅保存 SHA-256 摘要与签发邮箱，消费要求邮箱匹配且 `now < expires_at`；邮件 outbox 仅保存 Fernet 密文与 key epoch；回执不存密码、原始 token 或 JWT。保留任一挑战 / 回执 / 意图时拒绝降级。
- **注册策略只读查询**：`POST /v1/identity/recovery/registration-status`（`aap-identity-registration-status/v1`）支持 `read_status`（通过 Recovery facade `read_registration_status(jsonb)` 读取 Settings `identity_recovery_policy` 覆盖，缺失回落 owner 默认值）与 `read_deployment_default`（仅读 owner 运行配置）。公开 `/auth/registration-status` 绕过 API 进程缓存直读 owner，故障返回 `503` 不回退。详见 [ADR-0163](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0163-identity-registration-policy-owner.md)。

## 独立账号邮件执行

- 在同一 Compose 项目叠加 `-f docker-compose.identity.yml` 启动唯一邮件服务 `identity-mail-v2`（不再使用 `--profile mail-v2`；`--profile identity-issuer` 与邮件无关）。进程持续轮询 durable outbox，不依赖 API / Celery。
- 私有 `/ready` 检查两个 LOGIN 权限与 Fernet key 格式（不保证 SMTP 可达）。发送流程：先提交有限期领取租约 → SQL 锁外读取密文并发送 SMTP（等待期间续租）→ 按 DB 当前时间确认完成；过期租约可由另一实例接管。
- 语义：**至少一次**投递；临时故障 / DATA 后断线沿同一挑战、密文与 Message-ID 重试。错误 key epoch 保留待投递项不破坏有效挑战（轮换前应排空旧邮件或保留旧 key 执行器）。缺少 SMTP 配置或确定拒绝仅作废重置挑战，验证挑战保持有效。
- 凭据挂载：`IDENTITY_RUNTIME_MAIL_V2_DATABASE_URL_FILE`（`yoao_identity_mail_v2_client`）、`IDENTITY_RUNTIME_MAIL_SETTINGS_DATABASE_URL_FILE`（`yoao_identity_mail_settings_client`）、`IDENTITY_RUNTIME_RECOVERY_MAIL_KEY_FILE`（与内嵌 API / 独立 issuer 共享同一 Fernet 文件）。可选 `IDENTITY_MAIL_SMTP_*` fallback，Settings 配置优先。部署见[生产邮件部署](/ops/deploy/docker-compose#production-mail)，旧密钥迁移见[旧拓扑升级门禁](/ops/upgrade-guide#split-topology-upgrade)。

## 已接受 API-key 最终授权与同事务读取关系

- **最终授权**：`yoao_identity_v1.check_accepted_api_key(uuid,uuid,text[])`（`aap-identity-accepted-api-key/v1`）在训练 / 评估等持久操作最终写入前核验当前 owner、撤销、过期（等待后以 `clock_timestamp()` 判断）及 scopes，不读取或返回 key hash。调用方须先持账号 SHARE + 项目 KEY SHARE，再等待 key SHARE。详见 [ADR-0161](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0161-identity-current-authority-consumers.md)。
- **同事务只读关系**（`aap-identity-read-relations/v1`，均设 `security_barrier`，不向 PUBLIC 开放）：

| 关系 | 发布字段 |
| --- | --- |
| `yoao_identity_v1.account_profiles` | `id/name/email/role/is_active/status/avatar_ref`（含禁用 / 历史 role，无密码 / hash / 代次） |
| `yoao_identity_v1.invitation_audit_targets` | `id/project_id`（可空） |

消费者在自身 SQL 内保留权限范围、联接与排序，关系本身不做行级授权也不代替提交前账号事实锁。

- **Consumer 撤权脚本**（在迁移与宽授权之后应用）：

```bash
psql "$MIGRATION_DATABASE_URL" \
  -v expected_database="$DATABASE_NAME" \
  -v migration_role="$MIGRATION_ROLE" \
  -v identity_owner="$IDENTITY_OWNER_ROLE" \
  -v consumer_role="$API_RUNTIME_ROLE" \
  -f infra/docker/identity-consumer-grants.sql
```

撤销 Identity 私表 / 列 / 命令函数 / 私有 schema 权限，仅保留上述两视图 SELECT 与 `read_actor_facts`、三项账号锁、`check_accepted_api_key`。每次刷新宽授权后须最后重跑。详见 [ADR-0162](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0162-identity-read-relations-and-consumer-grants.md)。

- **内嵌运行角色私表撤权**：`lan-production-grants.sql` 与工作区 `grant_runtime` 同事务撤销应用角色对 Identity 私表的表 / 列权限，保留公开视图与既有命令能力。要求普通 LOGIN 与迁移操作者分离且**无任何角色成员资格**（`NOINHERIT` 仍允许 `SET ROLE`，不足以隔离）；若仍存在 PUBLIC 或遗留绕过则整笔回滚。详见[内嵌运行权限验收](/dev/concepts/module-deployment#identity-内嵌运行权限)。
