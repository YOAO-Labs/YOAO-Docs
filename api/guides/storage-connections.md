---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-21
---

# 存储连接器 API

基路径 `/api/v1/storage-connections`（管理 S3/OSS/MinIO 与 SFTP 连接器及主机白名单）。**密钥永不回显**，响应仅含 `secret_set: bool`。概念与 SSRF 防护见[存储连接器](/dev/concepts/storage-connections#ssrf-防护与主机白名单)。

> 加密密钥：本地用 `CONNECTOR_ENCRYPTION_KEY`，独立 Source 用 `ASSETS_SOURCE_CONNECTOR_ENCRYPTION_KEY[_FILE]`（须与导入进程一致）；缺密钥时创建/轮换/解密返 `503`，列表/改名不需要密钥。

## 端点与权限

| 端点 | 权限 | 说明 |
| --- | --- | --- |
| `GET` / `POST /storage-connections`、`GET /{id}` | 项目管理员 / 超管（API Key 读需 `datasets:read`） | 超管看全部，项目管理员看 `global` + 自建（查他人 `owner` 返 `404`）；`global` 创建/管理仅超管 |
| `PATCH` / `DELETE /storage-connections/{id}` | `owner` 创建者（即使降级为 employee/viewer）或超管；`global` 仅超管 | `PATCH` 必填 `expected_revision`（缺失 `422`，冲突 `409 connection_revision_conflict`）；API Key 写需 `datasets:write` |
| `POST /storage-connections/{id}/test` | 可使用该连接器者（`datasets:read`） | 过白名单真建连列举（最多采 20 项，DNS 5s / 列举 35s），仅证明 API 节点连通与列举 |
| `GET`/`PUT`/`DELETE /storage-connections/allowlist` | 仅超管 | 读写/重置数据库主机白名单覆盖（覆盖 env `CONNECTOR_HOST_ALLOWLIST`）；`PUT` 必传 `entries`，`entries=[]` 拒绝所有目标；loopback/link-local/保留段无条件拒绝 |
| `GET /storage-connections/deployment-sftp-preset` | 仅超管 | 返回 `{enabled, host, port}`，不含凭据/路径，不绕过创建校验 |
| `POST /api/v1/datasets/{id}/import-from-connection` | 项目管理员 / 超管 + `datasets:write` | `202` + `job_id`，冻结配置与加密凭据快照，受 `DATASET_IMPORT_MAX_FILES` / `MAX_TOTAL_BYTES` 约束 |

- **幂等与独立 Source**：创建/`PATCH`/删除/测试支持 UUID `Idempotency-Key`（创建 ID 等于该键，同键换请求冲突）；配置 `ASSETS_SOURCE_URL`+`TOKEN` 时四项变更/测试转发独立 Source（远程失败不回退），列表/GET 仍常驻 API 不碰密文。

## Schema 与约束

```text
S3   config: { endpoint, bucket, region?, base_prefix?, use_ssl? }   # endpoint 禁含 userinfo
     secret: { access_key, secret_key }
SFTP config: { host, username, port?, base_path?, auth_type: "password"|"key" }
     secret: { password } | { private_key, passphrase? }             # 二选一匹配 auth_type
```

- `kind` 与 `scope` 创建后不可改；`project_id` 历史字段被忽略（恒为 `null`）；`config` 拒绝未知键。
- `PATCH` 中 `config`/`secret` 传入非 null 时整体替换，省略/`null` 保留原值；配置或密钥变化时先锁外实测认证与列举，通过后再核对权限与修订原子落库（失败返 `400` 保留原值）。
- SFTP 匹配 `STORAGE_SFTP_ROOTS` 时复用固定公钥，其余走系统 `known_hosts`（独立 Source 用 `ASSETS_SOURCE_SFTP_KNOWN_HOSTS_FILE`）+ `RejectPolicy`。
- **关联存储位置**：每连接自动关联一份[受控存储位置](./storage-locations)，`StorageConnectionOut` 在创建、查询、列表与更新响应中直接返回服务端核验的 `location_id`（便于前端内联建源后自动选中，无需额外匹配）。被内容位置或用途绑定引用后，改向配置与删除返 `409`（改名与密钥轮换仍可用，密钥轮换会令旧能力证据失效）。审计动作见[AuditAction](/dev/concepts/audit-and-notifications#auditaction)。
