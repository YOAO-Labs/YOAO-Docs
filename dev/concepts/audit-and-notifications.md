---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-22
---

# 审计与通知

`audit_logs` 面向事后追溯与运营审计，`notifications` 面向在线提醒与待办收件箱。业务语义审计与通知由 route/service 显式调用；`AuditMiddleware` 另在 HTTP 写请求响应后旁路记录 `http.*` 元数据审计（不可替代业务审计）。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/audit-notification-flow.svg"
  alt="业务审计、自动 HTTP 元数据审计、通知偏好、持久化收件箱与 Redis 在线推送的分支流程"
  caption="审计与通知的写入、持久化和在线分发边界"
/>

> 一般通知非事务型 outbox；讨论事件采用 `defer_publish=True` 提交后尽力推送；**自助注销**与**白名单作业终态**由 Notifications owner 同事务写入持久 `notification_delivery_outbox`，提交后异步领取重试。

## 代码入口

| 区域 | 核心位置 |
| :--- | :--- |
| **Audit owner 与门面** | `apps/api/app/modules/audit/{append,query,read_relation}_*`（迁移 `0315`/`0317`）、`services/audit.py`、`middleware/audit.py`、`workers/audit.py`、`api/v1/audit_logs.py`、`services/audit_summary.py`（本地月报） |
| **Notifications owner 与投递** | `apps/api/app/modules/notifications/{preferences,append,read_state,delete,notification_delivery,delivery_worker,channel_contract,channel_crypto,channel_delivery_worker,org_drivers/*,personal_drivers/*}`（迁移 `0311`/`0314`/`0316`/`0318`/`bo0558`/`bo0574`）、`services/{notification,notification_channel_delivery,discussion_notifications}.py`、`workers/notification_delivery.py`、`api/v1/{notifications,notification_channels,ws}.py` |
| **作业终态与取消** | `services/async_job_{notify,terminal}.py`、`application/job_{terminal,cancellation}.py`、`services/job_execution_control.py`、`workers/signals.py` |

## Audit：记录发生了什么

- **模型与写入**：`AuditLog` 含 `actor_{id,email,role}`、`action`、`target_{type,id}`、`method`/`path`/`status_code`/`ip`/`request_id`、`detail_json`、`created_at`（历史行受 append-only trigger 保护；旧记录 `actor_email` 为空时仅在响应 DTO 投影当前 `User.email`，不回写 ORM）。
- **`AuditService.log()` / `log_many()`**：经 `yoao_audit_v1.append_events(jsonb)` 在调用方事务内追加并恢复 ORM identity（不自行 commit）；自动补 `actor_*`/HTTP 元数据/`request_id`。`log_many()` 用于单请求多条细粒度审计（如逐属性 `annotation.attribute_change`）。
- **查询与权限隔离（`GET /api/v1/audit`）**：`super_admin` 独占全局查询、月报、冷归档（`POST /audit/archive`）与全量导出（上限 `50,000` 行）；`project_admin` 严格限于所负责项目（含已删批次的 `detail_json.project_id` 追溯）。分区维护与冷归档说明见[审计归档](/api/guides/audit-archives)。

### `AuditAction`

`services/audit.py::AuditAction` 汇总高频动作（也允许显式字符串，如 `ai.preannotate.triggered`、`project.cleanup_orphans`）：

- 认证/用户/项目/数据集/批次/标注：`auth.*`、`user.*`、`project.*`、`dataset.*`、`batch.*`、`annotation.*`
- 审核与预标/追踪/Mask：`task.{submit,withdraw,approve,reject,reopen,skip}`、`preannotate.bulk_clear`、`mask_ai.candidate_accept`、`annotation.{mask_mutation,convert}`、`video_mask.{keyframe_correct,keyframe_operate}`、`video_tracker_job.*`、`video_correction_job.*`
- 在线学习：`training_dataset.*`、`training_job.*`、`training_study.*`、`model_release.*`、`active_learning.*`
- 反馈：`feedback.{created,status_changed,deleted,reconcile_drift}`
- 存储与目录：`storage_connection.{create,update,delete,test}`（`update` 仅记 `secret_rotated`，禁记明文）、`connector.allowlist_update`、`storage_location.{create,update,probe}`、`dataset_source.{create,update}`、`dataset_scan.{start,resume}`、`dataset_content.verify`、`storage.fault`（`services/storage_fault_events.py` 旁路独立事务记录本地读取/扫描/预览故障，锁等待 `250ms` / 语句 `1s` / 尝试 `2s` 超时，失败不改业务异常；详见[存储故障关联](/user-guide/superadmin/audit-logs#存储故障关联)）。

### `detail_json` 脱敏边界与审计冷归档

`detail_json` 仅放状态前后值、计数、原因与脱敏摘要，禁止存整份大几何或密钥：

| 审计动作 | 允许记录摘要 | 严禁写入 |
| :--- | :--- | :--- |
| `mask_ai.candidate_accept` | candidate/content digest、Prediction、版本、帧号、backend/pool/model、prompt 计数 | RLE counts、原图、scribble 点集、receipt、logits |
| `annotation.mask_mutation` / `convert` | task/operation、增改删 ID、面积/拓扑摘要或对象计数 | 完整 geometry、RLE counts |
| `video_mask.*` / `video_tracker_job.decision` / `video_correction_job.*` | operation/帧号/窗口/版本/前后 digest/model/lease | RLE counts、staged geometry、原始媒体、receipt、logits |
| `storage_location.*` / `dataset_content.verify` | 种类/修订/脱敏结果码或 run/路径摘要 | 绝对路径、根指纹、凭据、原图字节 |

- **冷归档（`audit_archive_outputs`）**：键为 `{year}/{month}/{archive_id}.jsonl.gz`（每月至多一个 `ready`），独立保存 `storage_ref` 与源行/压缩回执；条件 PUT 后全量读回核验才发布，读取校验单 gzip 成员（拒追加成员与尾部零填充）、SHA-256、顺序、UTC 月份与末尾元数据。

## Notification：提醒谁该处理什么

`Notification` 为按用户持久化收件箱（`user_id`、`type`、`target_{type,id}`、`payload`、`read_at`、`created_at`），配合 `WS /ws/notifications?token=...`（订阅 `notify:{user_id}`）实现双轨推送与离线补齐。

- **原生命令边界与纯游标收件箱**：偏好（`0311 preference_command`）、写入（`0314 append_notification`）、已读（`0316 read_state_command`）、删除（`0318 delete_command`）与游标收件箱读取（`yoao_notifications_v1.inbox_page_cursor[_scoped]`，迁移 `0535`，按 `(created_at DESC, id DESC)` 稳定排序并配备复合索引）均由 `yoao_notifications_v1` 持有；严格授权撤销普通 API LOGIN 对通知私表的直接读写。`GET /api/v1/notifications` 使用纯 Keyset 游标分页（`cursor`、`limit`、`unread_only`、`include_total`，移除 `offset`，非法游标返 `422`），响应返回 `{items, unread, next_cursor, has_more, total}`。`mark_read`/`delete` 在 `db.commit()` 后且确有变更时发布 `notifications.sync`。
- **偏好静音与弹出门控**：`notification_preferences.channels` 含 `in_app`（关闭时整个通知链**不写表也不推 PubSub**）、`toast`（缺省按 `preferences.policy.json` 的 `DEFAULT_TOAST_TYPES` 计算，关 `in_app` 不重置选择）、`email`（保留）。PUT 采用 JSONB 浅合并 `channels || patch` 并发布 `notifications.sync reason=preferences`。
- **可配置通知类型（`preferences.policy.json`）**：`bug_report.{commented,reopened,status_changed}`、`batch.{rejected,review_reopened,admin_locked,admin_unlocked,unarchived}`、`task.{approved,rejected,reopened}`、`failed_prediction.retry.{started,succeeded,failed}`（历史保留）、`export.{ready,failed}`、`job.{completed,failed,cancelled}`、`user.deactivation_{requested,completed}`、`feedback.{reply_created,status_changed,comment_mentioned}`、`annotation.comment_mentioned`。**不可静音特例**：`feedback.reconcile_drift`（仅发 `super_admin`）。
- **讨论事件（`discussion_notifications.py`）**：按当前项目/任务/批次与账号状态过滤收件人（状态变更递归收集全部有效后代作者），以 `defer_publish=True` 提交后推送；payload 不复制评论正文。
- **即时发布与 Durable Delivery**：普通发布由 `NotificationPublicationManager` 编排（默认内嵌 Redis，隔离部署可切独立 publisher 私网接口 `aap-notifications-immediate-publication/v1`）。自助注销与白名单作业终态写入 `notification_delivery_outbox`，由 `yoao_notification_publish_client`（Beat 每 10 秒 relay 或单一 `notifications-publisher`）按 at-least-once 领取并确认（[ADR-0121](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0121-identity-self-deactivation-and-notification-delivery.md)）。
- **外部通知渠道投递（内置组织与内置个人出站通道）**：组织级通道（`mode = 'builtin_org'`，对应 `org_drivers/*`）内置飞书私信（`feishu_dm`）、钉钉企业通知（`dingtalk_dm`）与企业微信应用通知（`wecom_dm`），由超级管理员配置对应厂商应用凭据（以 `YOAO_MASTER_KEY` 派生的 `notification_credentials` Fernet 子密钥加密存储并支持连通探测，新装自动初始化无需单独配置密钥），不再通过外部 HTTP 插件或容器部署；个人级通道（`mode = 'builtin_personal'`，对应 `personal_drivers/*`）内置 8 种公网 HTTPS 通道（飞书/钉钉/企业微信群机器人、WxPusher、Server酱、Bark iOS、Slack Incoming Webhook 与自定义 HTTPS Webhook），每用户凭据同样由该派生子密钥加密存于 `yoao_notifications_v1.user_notification_channel_bindings.secret_ciphertext`，通过 `next_dispatch_at` 按 `(user_id, channel_id)` 独立限流。两类内置出站驱动共享公网 HTTPS IP 绑定传输层（`channel_host_guard.py`），永久阻断私网、回环、云元数据、明文 HTTP 与重定向；用户填写的个人通道地址直接强制公网 HTTPS，无需预先手工维护域名白名单。
- **`async_jobs` 终态通知与收件箱可见性**：`completed`/`failed`/`cancelled` 对应 `job.{completed,failed,cancelled}`，白名单（`TERMINAL_NOTIFY_KINDS`）覆盖 33 类用户可见作业——包括预标/重试/导入/追踪（含视频逐帧预标成功/失败/跳过帧数摘要）、`create_tasks`、`media_backfill`、`training_preview`、`video_track_quality`、`point_cloud_quality`、`point_cloud_cross_frame`、`scene_cross_frame`、数据集扫描/登记/质量/导入、存储统计/核验/回收/迁移、Mask 质检修复与在线学习作业（`export` 独立发 `export.ready/failed`）。`NotificationDeliveryReadPolicy` 将无项目归属的个人后台任务纳入 `GLOBAL_ASYNC_JOB_KINDS`（严格保持账号与项目权限隔离），并在对应 `async_jobs` 行已被定期清理时回退读取通知 `payload.kind`/`project_id`，避免历史作业与导出通知消失。崩溃/撤销由 `workers/signals.py` → `application/job_terminal.py` 经 `reconcile_job_terminal` 同事务回填领域账本（保留 `partial`/`rollback_failed` 与评估/主动学习独立中断语义）。

## 反馈统一表(ADR-0027)

`annotation_feedbacks` 以 `anchor_type ∈ {project, task, annotation, pixel}` + `kind ∈ {issue, comment, reject, bug}` 统一历史散落表（[ADR-0027](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0027-annotation-feedback-unified-table.md)）：

| 阶段 | 状态 | 说明 |
| :--- | :--- | :--- |
| 新表与 API | ✅ 已落 | `GET/POST/PATCH/DELETE /feedbacks`，前端 IssueLayer 直读 |
| 双写与统一 view | ✅ 已落 | `v_annotation_feedback_unified` 对账视图；`FeedbackService.mirror_{bug_report,annotation_comment,task_reject}` 同事务双写（`bug_reports.project_id IS NULL` 暂不 mirror） |
| 切单源 | 计划中 | 对账零漂移 → 存量 backfill → 删旧写路径 |

每日 03:00 UTC 的 `reconcile_annotation_feedback` 核对各源镜像数，发现漂移写 `FEEDBACK_RECONCILE_DRIFT` 并通知全部 `super_admin`（见[反馈收敛与双写对账](./feedback-convergence)）。

- **讨论聚合与草稿**：`GET /tasks/{id}/discussion/page` 合并 `annotation_comments` 与原生任务留言（以 `(source, id)` 路由操作）；画布涂鸦存 `annotation_feedbacks.canvas_drawing`，前端 `DiscussionDraftProvider` 隔离会话内存草稿并用带命名空间的 5 分钟 `sessionStorage` 恢复活动涂鸦。

## 常见修改落点

| 改动目标 | 入口 |
| :--- | :--- |
| 新增业务审计 / 通知 | `services/audit.py` / `services/notification.py` + 对应 route |
| 通知偏好 / 已读 / 删除 | `api/v1/notifications.py` + `app.modules.notifications.{preferences,read_state,delete}` |
| 后台作业终态通知 / 领域账本 | `services/async_job_notify.py` + `reconcile_job_terminal` + `application/job_terminal.py` |
| 审计查询 / 导出 / 批次聚合 | `api/v1/audit_logs.py`、`api/v1/batches.py:list_batch_audit_logs` |

## 相关文档

- [审核模块](./review-module) · [反馈收敛与双写对账](./feedback-convergence) · [批次生命周期（端到端）](./batch-lifecycle-end-to-end) · [可见性与权限](./visibility-and-permissions) · [WebSocket 协议](/dev/reference/ws-protocol)
