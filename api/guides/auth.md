---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 认证

SDK/CLI 会话与敏感输出说明见[账户、管理与运维](/sdk/account-and-operations)。

## 登录、刷新、登出与 CAPTCHA

| 端点 | 关键契约 |
| --- | --- |
| `POST /api/v1/auth/login` | `{email, password, captcha_token?}` → `{access_token, token_type:"bearer"}`，默认有效期 **24h**（`access_token_expire_minutes`）；认证权威不可用返 `503`（勿作密码错误）；同 IP 连续失败达阈值（`login_captcha_threshold` 默认 5 次，窗长 3600s）返 `400 detail="captcha_required"`（头 `X-Login-Failed-Count`） |
| `POST /api/v1/auth/local-session/exchange` | `{bootstrap_token}`（16–2048 字符，**仅限 JSON 请求体**，出现在 URL query 返 `400 bootstrap_token_in_url_forbidden`；限 10 次/分并强校验本机 `Origin`/`Host`）→ `{access_token, token_type:"bearer"}`，供个人桌面版单次启动换取短期常规会话 |
| `GET /api/v1/auth/me` | `Authorization: Bearer <jwt-or-ak>` 返回当前主体信息，含当前部署版本标识 `edition`（`"team"` \| `"personal"`，由 `YOAO_EDITION` 决定） |
| `POST /api/v1/auth/refresh` | 仅 JWT（无需 body），允许过期 ≤ **7 天**换新 token，**单次消费并撤销原 JWT**（写入 `identity_revoked_jtis`，同一令牌重复续期返 `401 token_revoked`）；已登出/代际失效/停用/跨受控 issuer 切换返 `401` |
| `POST /api/v1/auth/logout` / `logout-all` | 撤销当前 JWT / 撤销全部 JWT 会话（**保留 API Key**）；切勿自动重试会话变更 POST |


## 个人版团队功能守卫（`YOAO_EDITION=personal`）

当部署运行在个人版（`YOAO_EDITION=personal`）时，全部团队协作与多用户管理端点均受 `require_team_edition` 守卫拦截并返回 `403`（`detail: {"reason": "team_edition_required", "message": "个人版未启用该团队协作功能"}`），包括：

- 账号注册、密码找回、邮箱验证与自助注销：`POST /auth/{forgot-password,reset-password,verify-email,send-verification-email,register-open,register}`、`GET/POST /auth/invitations/*`、`POST/DELETE /auth/me/deactivation-request`。
- 用户、分组与邀请管理：`/users/*`、`/groups/*`、`/invitations/*`。
- 团队协作与治理读面：`/audit-logs/*`、`/admin/analytics/*`、`/dashboard/reviewer/*`、`/dashboard/admin/people*`、`/dashboard/me/performance`、`/projects/:id/{transfer,members*,performance/*}`，以及批次分派、送审、驳回与审计端点。

## 工作台时长上报与账号偏好

- **时长批量上报**：`POST /api/v1/auth/me/task-events:batch`（1–200 条，`collector_version=session-v2`，幂等 `client_id` 冲突不覆盖；返回 `accepted`/`queued_async`/`discarded`，单条永久失效不阻断其余项）。详见[项目成员绩效数据](../../dev/concepts/project-performance.md)。
- **稀疏偏好与布局 CAS**：`GET`/`PATCH /api/v1/auth/me/preferences`：
  - `ui` 子树：`theme`（`light|dark|system`）、`secondary_bar_hidden`、`changelog_seen_version`；`workbench.common.showAnnotationComments` 默认 `true`。
  - `workbench.layout.workspace.contexts`：按 `annotate|review × image|video|3d` 原子替换单键，写入须带 `engine`（更新版引擎降级返 `409 layout_engine_downgrade`）。
  - `workbench.shortcuts`：按 `common`/`image`/`video` 桶内命令深合并（`null` 恢复默认、`[]` 停用、最多 2 条组合，修饰键限 `mod|alt|shift`，**禁传 `schemaVersion` 或 `null` 整桶**）。
  - `workbench.shortcuts.matchMode` 允许 `character`（默认，按输入字符）或 `physical`（按美式键盘位置）。例如 PATCH 请求体 `{"workbench":{"shortcuts":{"matchMode":"physical"}}}`。只改模式不会重置命令。旧账号可能尚无 `shortcuts` 子树，客户端按字符模式处理。
  - `namedPresets`（最多 5 条，名称 1–40 字符账号内唯一）：**出现即整表替换**，写入须在根部携带 `namedPresetsRevision` CAS token；冲突返 `409 named_presets_conflict`（须重读合并，禁止将 `currentRevision` 填回旧图重发）。

## 邀请、注册与账号恢复

- **邀请与接受**：`POST /api/v1/users/invite` 分别保存平台 `role`（项目管理员仅可邀 `employee`/`viewer`，且仅可管理本人签发的邀请）与可选 `project_id`/`project_member_role`（兼容校验：平台 `viewer` 仅限只读项目角色）；`GET /api/v1/auth/invitations/{token}` 校验；新账号 `POST /api/v1/auth/register` 或已有账号 `POST /api/v1/auth/invitations/accept` 均在使用时复核原签发人的项目与账号有效权限（项目负责人转移或签发人停用后失效链接不再授予权限），并在单事务内原子创建账号/组/项目成员与审计（重复接受幂等不重复加人，已有账号**不静默合并、不改平台角色**）。响应 `acceptance` 含 `next_action` 与 `active_batch_count`；开放自助注册 `POST /api/v1/auth/register-open` 固定创建 `viewer` 角色并遵循部署 `allow_open_registration` 与邮箱验证策略。
- **邀请邮件**：`POST /api/v1/invitations/{id}/send-email` 写 durable send intent 后由独立 MailV2 异步发信并等待实际投递结果（超时仍返 `502` 且**不作废/不轮换链接**；须调「新链接」才轮换 token）。
- **找回密码**：`POST /api/v1/auth/forgot-password` 统一返 `202`（1 小时有效，仅存 SHA-256 摘要，链接按系统设置 `frontend_base_url` 拼装，SMTP 明确拒绝作废该重置链）；`POST /api/v1/auth/reset-password` 要求 8–128 位（UTF-8 编码 ≤ 72 字节）含大小写及数字，重置后吊销全部 JWT。

## 停用、交接、恢复与注销

| 端点 | 行为 |
| --- | --- |
| `GET /api/v1/users/{id}/offboarding-preview` | 返回 `preview_version`、按项目/角色列出的 `receiver_options`、锁、API Key 与 `blockers` |
| `POST /api/v1/users/{id}/offboarding` | `mode="handoff"` 须按项目交接后停用；`mode="emergency_suspend"` 即刻停用并吊销 API Key（未交接项入 `unresolved`）；冲突返 `409` |
| `POST /api/v1/users/{id}/reactivate` | 仅可恢复 `suspended`/`emergency_suspended`（`deleted`/`historical_unknown` 不可恢复）；**不恢复已交接职责、旧会话或已吊销 API Key** |

### 自助注销申请

`POST /api/v1/auth/me/deactivation-request`（可选 `reason` ≤ 500 字符，不写 Audit/通知 payload）开启 **7 天冷静期**；期间 `DELETE .../deactivation-request` 可撤销（管理员停用/恢复不撤销申请）。超管申请或到期执行均强校验是否残留另一名启用且未申请注销的超管，否则返 `400`。独立软删除见[人员管理](../../user-guide/superadmin/user-management.md)。

## 管理查询、批量操作与分派

- **分页查询与范围**：`GET /api/v1/users/query`（返回每项 `is_managed` 与 `is_lifecycle_managed`，跨项目员工后项为 `false`）、`/users/stats`、`/users/export?format=csv|json`、`/groups/query`、`/invitations/{query,stats,export}`。
- **批量邀请 / 改组**：先 `POST /users/bulk-invite/preview` 或 `/users/groups/bulk/preview` 再执行；每行独立保存点，失败行返 `retryable`（批量改组 `group_id: null` 表示清除）。
- **平台角色预览**：`GET /api/v1/users/{id}/role/preview?role=<platform-role>`（仅超管，拒历史 `annotator`/`reviewer`；变更不级联改写既有项目成员关系）；项目内角色走[成员管理](./projects#成员管理)。
- **批次分派**：项目分派 `POST /projects/{id}/batches/distribution-preview` → `distribution-apply`（可选 `batch_ids` ≤ 500，`only_unassigned=false` 才覆盖）；单批走 `/batches/{bid}/assignment-preview` → `assignment-apply`（`null` 清除）。均须原样带 `preview_version`（409 重预览）。

## API Key {#api-key}

长期凭证（`ak_<随机串>`，与 JWT 同用 `Authorization: Bearer`），仅创建与轮换瞬间返回一次明文：

```http
GET/POST /api/v1/me/api-keys · PATCH/DELETE /api/v1/me/api-keys/:id · POST .../rotate
```

- `PATCH` 省略 `expires_in_days` 不改，显式 `null` 改为永不过期（`name`/`scopes` 禁传 `null`，返 `422`）。
- **权限 scope 警告**：已强制 scope 为 `annotations:read/write`、`datasets:read/write`（20 条数据集路由全覆盖）、`predictions:read`（`"*"` 通配全权，缺 scope 返 `403`）。**scope 不是全局只读隔离**——未挂 scope 的路由仍继承所属账号角色，受限集成须使用低权限账号建 Key。

常见状态码：`401`（凭据无效/过期）、`403`（权限/scope 不足）、`409`（预览/版本冲突或状态不可恢复）、`422`（校验失败）、`429`（限流）、`503`（认证权威不可用）。安全模型见[安全模型](../../ops/security/)。
