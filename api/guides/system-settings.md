---
audience: [dev, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-15
---

# 系统设置

以下端点**仅限 `super_admin`**。设置写入数据库覆盖，环境变量为部署默认值；主机白名单见[存储连接器](./storage-connections.md)。SDK 使用 `client.system_settings`，CLI 使用 `yoao system-settings`（示例见[账户、管理与运维](/sdk/account-and-operations)）。

| 方法与路径 | 行为 |
| --- | --- |
| `GET /api/v1/settings/system` | 读取 37 项运行时参数的有效值、来源 `metadata`、49 项只读脱敏 `runtime_baseline` 与不透明 `version`（密码不回显） |
| `PATCH /api/v1/settings/system` | 在串行化事务内更新显式白名单字段 |
| `POST /api/v1/settings/system/reset` | 原子删除指定 `keys` 覆盖恢复部署默认并写审计 |
| `POST /api/v1/settings/system/test-smtp` | 用已保存配置向当前管理员发真实测试邮件（限 3 次/分） |
| `GET /api/v1/settings/plugins` | 读取 8 组插件出网白名单（数据库覆盖/环境回退）、`version` 与加密密钥/训练器运行就绪态 |
| `PUT /api/v1/settings/plugins/allowlists` | 原子更新指定插件出网白名单（支持 `expected_version` 乐观锁；`personal_notification_egress_host_allowlist` 仅接受公网域名/单公网 IP） |
| `DELETE /api/v1/settings/plugins/allowlists/{key}` | 清除单项插件出网白名单覆盖并回退部署环境变量 |

## 字段语义与并发控制

- **空值区分**：`PATCH` 保留合法 `false`/`0`/`""`；**`null` 表示忽略字段（不重置覆盖）**；清除 SMTP 密码传 `smtp_password: ""`，恢复默认须走 `/reset`。
- **乐观锁 `409`**：`PATCH`/`reset` 推荐传 `expected_version`（冲突返 `409` 并在 `detail.settings` 附最新非敏感读回）；未知字段/超范围返 `422`。
- **预算冻结**：连接器导入的两项预算（`dataset_import_max_files`/`dataset_import_max_total_bytes`）在作业受理时快照，后续修改不影响已受理任务。参数范围与缓存传播见[运行时覆盖契约](../../dev/concepts/system-settings.md)。
