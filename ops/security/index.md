---
title: 安全模型
audience: [ops]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 安全模型

本页描述平台内置的应用层安全与访问控制机制；HTTPS / WAF / 网络隔离见[生产部署](/ops/deploy/docker-compose)与[网络安全](/ops/deploy/network-security)。

## 1. 威胁模型摘要

| 威胁 | 缓解机制 | 实现位置 |
| --- | --- | --- |
| 凭证泄露 / 撞库 | 密码 ≥8 位含大小写数字 + 登录限流（5/min）+ Turnstile + JWT 黑名单 / 代际号 | `core/password.py`、`auth.py`、`core/token_blacklist.py` |
| 越权访问 | 平台角色 + 项目成员角色双层授权，集中解析固定能力集 | `services/project_access.py`、`core/permissions.py` |
| 邀请滥用 / 刷号 | 滚动 24h 邀请配额（默认 30）+ 开放注册 3/min + `viewer` 零写权限 | `services/invitation.py`、`auth.py` |
| 审计篡改 | PostgreSQL `BEFORE UPDATE/DELETE` 不可变触发器 | `alembic/versions/0001_baseline.py`（原 `0032`） |
| 数据泄露 | 导出须 `export.annotations` 能力 + 审计打点；Sentry `_sentry_before_send` 屏蔽 `Authorization` | `services/audit.py`、`main.py` |
| CSRF / XSS / DoS | `Authorization: Bearer` + 生产 CORS 白名单 + React 转义 + SlowAPI 限流 / ML 超时 / Redis 连接上限 | `main.py`、`core/ratelimit.py`、`config.py` |

## 2. 平台角色与项目能力

- **平台角色（`PlatformRole`）**：`super_admin > project_admin > employee > viewer`（历史全局 `annotator`/`reviewer` 不再参与授权）。
- **项目角色（`ProjectRole`，`project_members` 唯一来源）**：`annotator` / `reviewer` / `viewer`，经 `resolve_project_access` 映射固定能力集（`project.{read,manage}`、`member.{read,manage}`、`task.read`、`annotation.write`、`review.write`、`export.annotations`、`performance.read`）；无成员关系且非合法管理者即 fail closed，不回退全局角色。API key scope 取交集，`*` 不授予项目访问。

| 平台 / 项目能力 | `super_admin` | `project_admin` | `annotator` | `reviewer` | `viewer` |
| --- | :---: | :---: | :---: | :---: | :---: |
| 创建 / 删除项目、成员角色变更 | ✅ / ✅ | ✅ / 仅自有项目 | ❌ | ❌ | ❌ |
| 邀请用户 | 全部平台角色 | `employee` / `viewer` | ❌ | ❌ | ❌ |
| 平台角色变更 / 系统设置写 | ✅ | ❌（设置仅读） | ❌ | ❌ | ❌ |
| 标注写 / AI 接受 | 既有管理路径 | 自有项目 | ✅（受任务 / 锁检查） | ❌ | ❌ |
| 审核通过 / 退回 | 非自审 | 自有项目非自审 | ❌ | ✅（非自审） | ❌ |
| 全项目 / 批次 / 选定任务导出 | ✅ | 自有项目 | ❌ | ✅ | ❌ |

角色变更走「预检 → CAS 写入 + 原子交接」（见[可见性与权限](../../dev/concepts/visibility-and-permissions#成员角色变更与交接)与[角色迁移 runbook](../runbooks/project-role-migration.md)）。

## 3. 鉴权、注销与邀请流程

- **JWT（HS256）**：默认 TTL 24h（`ACCESS_TOKEN_EXPIRE_MINUTES`），claims 含 `sub/role/jti/gen/exp/iat`；生产禁止默认 `SECRET_KEY`。单设备登出将 `jti` 写入 Redis 黑名单（TTL = 剩余有效期），全设备登出递增 `gen` 令旧 JWT 全失效。

<ExcalidrawDiagram
  src="/diagrams/ops/security/logout-lifecycle.svg"
  alt="单设备登出将 JWT jti 加入 Redis 黑名单，全设备登出递增用户 token generation 使旧 token 失效"
  caption="JWT 单设备与全设备注销链路"
/>

- **邀请与开放注册**：`POST /api/v1/users/invite` 签发限时链接（`invitation_ttl_days` 默认 7 天，可选经 `identity-mail-v2` 发送邀请邮件）；`GET /auth/invitations/{token}` 区分 `404`（无效）与 `410`（已用 / 撤销 / 过期）；`POST /auth/register` 建号并视为邮箱已验证（邀请链接为 bearer 凭据，勿入公开日志）。开放注册 `POST /auth/register-open` 固定 `viewer`（3/min），受 `ALLOW_OPEN_REGISTRATION`、`REQUIRE_EMAIL_VERIFICATION`（生产默认开，24h 一次性验证链接）与 Turnstile 约束。

<ExcalidrawDiagram
  src="/diagrams/ops/security/invitation-lifecycle.svg"
  alt="管理员创建并复制邀请链接、被邀请人公开解析 token、注册后保留邀请接受记录并签发访问令牌的流程"
  caption="邀请链接的创建、解析与接受生命周期"
/>

## 4. 审计日志、响应头与 CORS

- **审计日志（`audit_logs`）**：记录 `actor_{id,email,role}`、`action`（`AuditAction`）、`target_{type,id}`、`method/path/status_code`、`ip`（取 `X-Forwarded-For` 首值）、`detail_json`、`request_id`。PostgreSQL 触发器拒绝一切 `UPDATE`/`DELETE`（仅 GDPR 清理通过 `SET LOCAL app.allow_audit_update = 'true'` 豁免；`pg_restore` 走 COPY 不受影响）。
- **生产安全响应头**（`middleware/security_headers.py`，仅 `production` 启用，`/metrics` 子应用豁免；[ADR-0010](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0010-security-headers-middleware.md)）：`HSTS`（`max-age=31536000; includeSubDomains`）、`nosniff`、`X-Frame-Options: DENY`、`strict-origin-when-cross-origin` 与 nonce 收紧 CSP（Nginx 用 `$request_id` 替换 `__CSP_NONCE__`，允许 `https://challenges.cloudflare.com`）。
- **CORS**：生产必填非空 `CORS_ALLOW_ORIGINS`，自动忽略 `CORS_ALLOW_ORIGIN_REGEX`，收紧 methods / headers 白名单（自定义 `CORS_ALLOW_HEADERS` 时须保留 `Idempotency-Key`；`expose_headers` 含 `Idempotency-Key`）。

## 5. 数据泄露面与纵深防御

- **导出与已签发 URL 边界**：导出在创建 / 执行 / 缓存命中 / 下载四时点校验 `export.annotations` 并记审计。S3（RustFS / MinIO）预签名 GET 默认 1h（对齐 10 分钟网格利于缓存），导出 7 天；**撤销成员不撤销已签发直链**（评论附件已改认证 API 直读，返回前重核权限）。
- **数据库最小权限与任务视图边界**：普通应用账号经 `infra/docker/pg-ordinary-runtime-grants.sql`（或 LAN 的 `pg-lan-production-grants.sql`）受限授权，禁止直接读取或删除 `public.project_task_views` 与各模块私有表，并以 `pg-ordinary-runtime-verify.sql` 校验零多余权限。
- **插件、单根密钥与远端 SSH 节点边界**：`YOAO_MASTER_KEY` 仅 API 可读，通过 HKDF 派生推理解密、通知解密与远端 SSH 私钥加密子密钥（`node_ssh_key_wrap`）；插件出网与地址校验由 `PLUGIN_SECURITY_PROFILE`（`default` / `strict`）统一管控；SSH 远端节点配对仅写入受限 Ed25519 公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`），主机指纹变更立即阻断操作；官方与第三方 stdio 格式适配器在容器与宿主机运行于无网 `bwrap`（Linux）或 AppContainer（Windows）沙箱中。
- **离职与 UserBrief 边界**：离职 `preview_version` 仅作不可信 compare token（不写日志 / JSONB），`user.offboard` 审计仅记 `reason_present`，提交同事务推进代际、撤 API key 与重置链接（[ADR-0128](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0128-independent-identity-offboarding-commands.md)）。内部批量 `UserBrief` 仅向已完成业务授权的调用方返回 6 字段最小资料（[ADR-0129](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0129-identity-batched-user-brief-reads.md)）。
- **存储、保留与站点 Agent 安全边界**：
  - 受控目录基于 Linux `openat2` 只读打开（拒 `..`、符号链接、跨子挂载）；SFTP 强制 `STORAGE_SFTP_ROOTS` 固定公钥与 root 拥有的 `ChrootDirectory` 只读 jail。
  - 严格媒体读取在 I/O 前后复查账号 / 权限 / API Key 状态，并完整校验 SHA-256、字节数与维护门禁。
  - 位置变更、维护状态、归档、九用途切换、保留策略与准确版本回收统一采用 5 分钟 `impact_token`（绑定操作者 / Key / 修订 / 关系指纹，漂移返 `409`）。
  - 物理操作未收尾时 `storage_operations` 与回收 tombstone 持久保留责任，绝不按 TTL 自动清零。
  - 站点 Agent 仅出站 HTTPS（校验证书、拒重定向与代理），配对码 10 分钟单次消费（中心仅存 SHA-256），Agent Bearer ≤30 天且撤销后仅允许回报已有命令 `closed`。

## 6. 建议日志告警与关键文件

- **日志告警**：单 IP 5m 内 `auth.login` 401 ≥ 20；出现 `system.bootstrap_admin`；数据库出现 `audit_logs rows are immutable` 异常（P0）。
- **关键文件**：`apps/api/app/db/enums.py` · `services/{project_access,audit,invitation,user_lifecycle,user_brief}.py` · `core/{permissions,password,security,token_blacklist,ratelimit}.py` · `middleware/{audit,security_headers}.py` · `scripts/bootstrap_admin.py` · `tests/{test_auth,test_audit_immutability}.py`。
