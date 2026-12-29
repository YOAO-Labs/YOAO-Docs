---
title: 账户、管理与运维
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-29
---

# 账户、管理与运维

| Python 命名空间 | CLI 命令组 | 用途 |
| --- | --- | --- |
| `auth` | `auth` | 登录、会话、注册、邀请接受、密码恢复与邮箱验证 |
| `account`、`avatars` | `account` | 当前账户资料、偏好、头像、自助注销与任务事件 |
| `api_keys` | `api-keys` | 当前账户密钥创建、补丁、轮换与吊销 |
| `users`、`groups`、`invitations` | 同名 | 用户生命周期、分组、邀请与分页查询 |
| `health`、`ml_capabilities` | `health`、`ml-capabilities` | 根健康报告、协议与在线能力发现 |
| `system_settings`、`audit_logs` | `system-settings`、`audit-logs` | 系统覆盖配置、审计读取与导出 |
| `storage_connections` | `storage-connections` | 外部存储配置、主机白名单与连通性测试 |
| `admin_operations`、`ml_diagnostics`、`project_ml` | 同名（连字符） | 预标清理、分析、后端探测与项目推理控制 |

## 身份、凭据与邀请

- **会话不自动切换**：`auth.login` / `refresh` / `logout_all` 返回新 JWT，不会自动更新当前 `Client` 或写配置；`refresh`/`logout` **仅支持 JWT**（API key 不可替代）。
- **敏感输出保护**：API key 创建/轮换、邀请链接、临时密码在文本模式须加 `--show-secret`（或用 `--json`）；模型 `repr` 隐藏凭据，显式 JSON 序列化保留凭据（勿写入普通日志）。
- **邀请与密码**：创建与 `resend` 均不发邮件（`resend` 轮换 token 使旧链失效，`send-email` 才发邮件）；平台 `role` 与 `project_member_role` 不可互换；注册密码 8–128 位含大小写及数字。个人版（`YOAO_EDITION=personal`）关闭用户/分组/邀请/审计/分析等团队管理端点并返 `403 team_edition_required`。

## 当前账户、偏好与任务事件

- **偏好 CAS**：`PATCH` 仅传变更键（勿整份回写 `GET`）；命名预设变更须带 `namedPresetsRevision`，`409` 后重读核对。
- **头像与注销**：头像 multipart 上限 **2 MiB**（转 WebP，公开下载用 32 位小写 hex token）；改密返 204 不吊销全部 JWT/API key；自助注销含 7 天冷静期（管理员停用/恢复不撤销申请，超管需留至少一名启用超管），见[认证与账号生命周期](/api/guides/auth#自助注销申请)。
- **心跳与任务事件**：`heartbeat` 需显式调用；任务事件仅提交已结束区间并复用稳定 `client_id`，`discarded > 0` 时 CLI 输出完整回执后退出 `1`。

## 用户生命周期与批量结果

- **分页优先**：Agent 优先用 `users.query` / `groups.query` / `invitations.query`（旧 `users.list` 对项目管理员可能返回全局 active employee 并忽略 `project_id`）；核对 `is_lifecycle_managed` 判断操作权。
- **离职与停用**：离职须先 `preview` 再原样提交 `preview_version`（`409` 须重预览）；平台角色变更无 CAS token 且仅超管可用；紧急停用吊销的 API key 恢复后不自动还原。
- **批量部分失败**：批量邀请与分组 `apply` 允许部分成功，`failed > 0` 时 CLI 输出完整 JSON 后退出 `1`（`preview` 退出 `0`）。批量分组**必须显式包含 `group_id`**（UUID 分配，`null` 清除，不可省略）。

## 健康、系统配置与审计

- **根健康**：`client.health` 访问 origin `/health*`（无 `/api/v1`，无需 API key）；组件故障返 `503` JSON 时 SDK 仍返回 typed report，CLI 输出报告后退出 `1`。超管详诊走 `admin_operations.system_health()`。
- **系统设置（仅超管）**：`GET` 返回 37 项运行时参数、来源 `metadata` 与只读脱敏 `runtime_baseline`（`RuntimeBaselineItem`）；`PATCH` 省略与 `null` 均不改，`smtp_password=""` 显式清除；恢复默认用 `reset`；推荐带 `expected_version`（`409` 重读）。`test-smtp --yes` 真实发信且限 3 次/分钟。
- **API Key `patch` vs `update`**：typed `api_keys.patch(..., ApiKeyUpdateRequest(expires_in_days=None))` **清除**有效期；旧 `update(..., expires_in_days=None)` 保持不修改语义。
- **审计**：项目管理员仅见负责项目；归档、UTC 月汇总与导出仅超管可用。`detail_key` / `detail_value` 成对提交（空字符串有效）。同步导出上限 **50,000 行**（超限 `413`），归档分页会加载整月数据。

```bash
yoao audit-logs list --query filters.json --json
yoao audit-logs monthly-summary 2026-10 --json
yoao audit-logs export --out audit.csv --yes --json
```

## 连接器与 ML 运维

- **连接器**：密钥只写不回读；S3 endpoint 禁带 URL 凭据；SFTP 密码与私钥二选一匹配 `auth_type`；主机白名单**显式 `entries=[]` 拒绝所有目标**（不可省略）。`storage_connections.test` 真实连通并写审计，HTTP 200 仍须查 `ok`。
- **ML 诊断与推理**：`probe`/`observe` 发起真实网络请求（`observe` 探测插件管理的推理服务；须为合法 HTTP(S) base URL，无 userinfo/query/fragment；已移除旧 `runtime_hints` 与 `project_ml.create_backend`）；`smoke_test` 的 `auto_unloaded` 不证明显存已释放，须再读 residency；超管可通过 `ml_diagnostics.inference_readiness()`（`yoao ml-diagnostics inference-readiness`）查活跃实例 5 项推理就绪清单，或用 `ml_diagnostics.reset_gpu_arbiter_ledger()`（`yoao ml-diagnostics reset-gpu-ledger`）重置 GPU 仲裁账本。项目 `warmup` 要求已启用且可能驱逐共享权重；`predict-test` 临时推理，`predict-frame` 落库 Prediction；`context.mask_prompt_source` 另需 `annotations:read`。
- **预标清理与分析**：`bulk-clear` 须逐批核对 `succeeded/skipped/failed`（无幂等，勿重发重复 batch ID）；分析面板 `days` 为 1–365，DuckDB 未就绪返 `503`。
