---
audience: [super_admin]
type: reference
status: stable
last_reviewed: 2026-12-07
---

# 审计日志

`audit_logs` 是平台关键操作的**不可变**追踪流水，由数据库 trigger 守护，默认拒绝任何 `UPDATE` / `DELETE`（仅受三重门禁保护的 E2E fixture reset 例外，见[E2E 数据隔离](../../dev/troubleshooting/dev-data-preservation)）。

## 权限边界与表结构要点

- **角色范围**：前端入口 `/audit`、月度概览、历史归档与导出**仅限 `super_admin`**；`project_admin` 仅可通过 API 读取本人当前负责项目的审计列表（按主对象数据库归属优先过滤，全局用户、系统及无可靠项目归属事件不可见）。脚本操作见[账户、管理与运维](/sdk/account-and-operations)。
- **历史保留**：`actor_id` 为 `ON DELETE SET NULL`；`actor_email` 记录操作发生时邮箱（旧记录为空且账号仍在时回退显示当前邮箱，不改写历史）。

## 覆盖动作与脱敏边界

命名遵循 `命名空间.动词`：

| 命名空间 | 典型动作 |
| --- | --- |
| 用户与权限 | `auth.login/logout/logout_all`、`user.invite/register/role_change/deactivate/delete/profile_update/password_change/password_admin_reset` |
| 项目与审核 | `project.create/update/delete/transfer/member_add/member_remove/export`、`task.submit/withdraw/review_claim/approve/reject/reopen/accept_rejection/skip` |
| 数据与批次 | `dataset.create/delete/import/link/unlink`、`storage_connection.create/update/delete`、`batch.created/status_changed/deleted/distribute_even/bulk_archive/bulk_delete/export` |
| 标注与 Mask | `annotation.create/update/delete/import/group/bulk_update/comment_add/comment_delete/mask_mutation/convert`、`video_mask.keyframe_correct/keyframe_operate` |
| AI / ML | `predictions.import`（正式导入记录 `job_id`，预检不写入）/`purge`、`failed_prediction.dismissed/restored`、`video_tracker_job.*`、`video_correction_job.*`；以及以**原始字符串**写入的 `ml_registry.*`、`ml_service_pool.*`、`ml_backend.*`（未入 `AuditAction` 枚举，SQL 可按 `LIKE` 检索） |
| 系统 | `system.settings_update`、`system.bootstrap_admin`、`audit.export`、`audit.archive` |

> **有界摘要与脱敏**：原生 Mask、实例操作、标注转换与视频纠错审计只记录对象/版本、窗口、backend/pool/model、候选数量、fallback 与 digest 摘要，**绝不记录** RLE counts、完整几何、笔迹坐标、logits、receipt 或原始 prompt 正文。

## 存储故障关联

按动作「存储访问故障」与对象类型 `storage_location` 可按位置 ID 排查，或从存储位置来源诊断跳转（仅超管可见，不触发扫描或重读原件）：

- **`category` 分类**：`root_unavailable`（配置根不可用或根身份变化）、`access_denied`（认证/权限拒绝）、`source_changed`（读取/摘要核验不符）、`preview_failed`（预览生成失败）。单文件缺失不推断根挂载丢失，错误客户端 SHA 不推断源文件变化。
- **字段与脱敏**：`location_id / source_id / dataset_id / item_id / asset_id / task_id / run_id / job_id / registration_id` 仅在实际解析到时记录，缺失不补造；HTTP 读取保留安全 `request_id`。记录不含完整路径、对象键、签名 URL、密钥或原始异常。
- **覆盖边界**：当前覆盖数据集来源核验读取、引用图片读取、扫描失败与预览生成；审计仅证明当时观测到故障，**不能以“没有事件”断言原件当前可读**（观测库不可用可能漏记）。预览失败与原件故障分开记录，观测写入失败不影响正常业务响应。

## 查询、月度概览与导出限制

- **空值精确匹配**：按 `detail_key` + `detail_value`（JSONB GIN 索引）过滤时，**空白 `detail_value` 表示精确匹配空字符串**，不会省略该条件。默认仅显示业务事件（排除 `http.*` 中间件行），与月度概览及导出共享同一口径。
- **UTC 月度概览**：历史完整日读日聚合物化视图，之后由在线分区实时补齐（刷新延迟时自动扩大补齐范围，不静默漏数）；仅覆盖在线保留期，超期月份须走归档接口。月报本地计算，无需额外服务，见[审计月报 API](../../api/guides/audit-summary)。
- **同步导出上限**：CSV / JSON 同步流式导出上限 **50,000 行**，超限须缩小过滤条件。

## 分区保留与历史归档

- **月分区**：按月分区，默认在线保留 **12 个月**（由运维 cron 预建下月分区）。
- **读取归档（仅超管）**：仅列出已发布归档（未确认写入不展示）；分页读取单页最多 **1,000 行**，每次请求完整核验后再返回。末尾 `_partition_meta` 计为一行，故 `total` 比实际审计事件数多 1。
- **归档绑定校验**：历史归档按创建时保存的 bucket 与内容摘要读取，修改新归档写入 bucket 不影响旧归档；缺少独立归属的旧归档返回冲突，不从当前 bucket 猜测。中途撤权、凭据过期、维护状态变更或内容损坏均阻断返回，详见[审计归档 API](../../api/guides/audit-archives)。

<details>
<summary>直接 SQL 与接口查询示例</summary>

```bash
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT created_at, actor_id, action, target_type, target_id, detail_json
   FROM audit_logs
   WHERE created_at > NOW() - INTERVAL '1 day'
     AND action LIKE 'task.%'
   ORDER BY created_at DESC LIMIT 50;"
```

- 月报：`GET /api/v1/audit-logs/monthly-summary?month=2026-08&business_only=true`
- 导出：`GET /api/v1/audit-logs/export?format=csv&from=2026-01-01&action=task.reject`
- 归档分页：`GET /api/v1/audit-logs/archives/{year}/{month}?limit=100`（续页传 `&cursor=<next_cursor>`）

</details>
