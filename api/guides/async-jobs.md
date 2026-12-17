---
audience: [project_admin, super_admin, developer]
type: reference
status: stable
last_reviewed: 2026-12-17
---

# 异步任务（`async_jobs`）

`async_jobs` 是统一通知抽屉（打开时按需拉取，关闭态零高频轮询）与 `/ai-pre/jobs` 历史的统一汇总索引；各类长任务按需保留各自专表（如 `VideoTrackerJob`）作为领域真值。同终态重复写入不重算 `completed_at`，也不覆盖已有 `cancelled`。

## 派发、恢复与保留策略

- **持久派发**：业务事务内落盘任务名、参数与稳定执行 ID，提交后直投 Celery broker；Beat 定时触发 `celery-worker-jobs-recovery` 重投到期未确认派发（仅专用恢复 worker 持领取/确认双函数账号；恢复不保证 exactly-once，由各领域自行防重）。
- **清理策略**：每日 **04:15 UTC** `purge-old-async-jobs` 清除超 **30 天**的终态行（`completed`/`failed`/`cancelled`）；`pending`/`running` 永不自动清。清理不删除扫描/登记/质量等长期领域账本。

## 端点与软取消契约

| 端点 | 权限与契约 |
| --- | --- |
| `GET /api/v1/async-jobs` | 按 `user_id` 过滤（超管全局）；支持重复 `status`/`kind`、`project_id`、`search`、纯 Keyset 游标分页 `cursor`、`limit`（1–200，默认 50）与 `include_total`（默认首页计算 `total`，深页跳过 `COUNT(*)` 返 `null`；不再支持 `offset`，非法游标返 `422`），响应返回 `{items, next_cursor, has_more, total}` |
| `GET /api/v1/async-jobs/{id}` | owner 或超管（非 owner 返 `403`，缺失 `404`）；导出仅在完成且 `download_url`/`expires_at` 有效时提供下载（见[导出归属与期限](export.md#产物归属与固定期限)） |
| `POST /api/v1/async-jobs/{id}/cancel` | 协作软取消，返 `{id, status: "cancelled"\|"cancel_requested"}`（终态返 `409`，不可取消 kind 返 `400 not cancellable`）。保留 API Key 领域 scope 校验（如扫描/登记/质量需 `datasets:write`，存储维护需 `*`） |
| `POST /api/v1/async-jobs/{id}/retry-failed` | 仅 `batch_predict` owner（project_admin/super_admin），持久批量任务按 `result.batch_result_scope` 分页读取失败成员，旧任务按保存的 `failed_prediction_ids` 重试。已受理返 `202`，无失败记录返 `409` |

- **可取消 `kind`（23 类）**：`predictions_import`、`dataset_import`、`dataset_scan`、`dataset_registration`、`storage_usage`、`managed_original_verification`、`managed_original_reclaim`、`storage_migration_inventory`、`storage_migration_copy`、`dataset_quality`、`dataset_quality_review`、`audit_archive`、`batch_predict`、`create_tasks`、`export`、`point_cloud_cross_frame`、`scene_cross_frame`、`point_cloud_quality`、`mask_qc`、`mask_repair`、`mask_format_import`、`training_dataset`、`sample_evaluation`。（`prediction_retry`、`mask_repair_rollback`、`video_tracker` 不可经此取消，视频追踪走自身取消接口。）
- **协作取消边界**：`batch_predict`/`audit_archive` 与结果提交共用作业行锁（取消先提交则丢弃在途、已提交保留，已完成返 `409`）；`mask_repair` 留 `partial`（见[Mask 质检批量修复](./tasks-and-annotations.md#mask-质检批量修复)）；`dataset_scan` 仅超管可读/取消，进度按累计计数与 `complete` 表达。

## 终态通知与存储任务推进观测

- 已开始执行的持久批量图片预标注进入 `cancelled` 后，`result` 包含 `success_count`、`failed_count`、`skipped_count`、`total_cost` 和失败重试所用的 `batch_result_scope`。在取消生效前已提交的预测仍可查询。
- **终态通知**：白名单共 33 类作业（含 `batch_predict`（含视频逐帧成功/失败/跳过帧数摘要）、`prediction_retry`、`video_tracker`、`video_correction`、`predictions_import`、`dataset_import`、`dataset_scan`、`dataset_registration`、`dataset_quality`、`dataset_quality_review`、`media_backfill`、`storage_usage`、`video_asset_retry`、`managed_original_verification`、`managed_original_reclaim`、`managed_reference_reconciliation`、`storage_migration_{inventory,copy}`、`create_tasks`、`audit_archive`、`mask_{qc,repair,repair_rollback,format_import}`、`point_cloud_cross_frame`、`scene_cross_frame`、`point_cloud_quality`、`video_track_quality` 以及在线学习 `training_{dataset,run,preview}`、`sample_evaluation`、`active_learning_round`）发送 `job.completed/failed/cancelled`（`target_type=async_job`，同用户同作业去重）；`export` 仍发 `export.ready` / `export.failed`（`target_type=export`）。无项目归属的个人后台任务在收件箱按账号隔离展示；`purge-old-async-jobs` 清理过期 `async_jobs` 后，对应历史通知与导出通知仍保留可见。
- **存储实际推进观测**：`dataset_scan`、`dataset_registration`、`storage_usage`、`storage_migration_inventory`、`storage_migration_copy` 额外返回可空 `last_progress_at` 与 `progress_observation`（`schema=1`、`execution_id`、`stage`、`unit`、`completed`、`sequence`、`idle_seconds`、`attention_after_seconds=900`）。**仅真实业务提交进展刷新时间**（claim/续租/普通百分比不刷新）；`idle_seconds >= 900` 仅作核实提示，不等于卡死（见[无进展提示](../../ops/runbooks/celery-worker-stuck.md#存储任务的无进展提示)）。

> 实时预标注进度（`global:prediction-jobs` Redis pub/sub，秒级，仅 `batch_predict` 进行中）与进行中 `async_jobs` 统一汇聚在右侧通知抽屉（`NotificationsDrawer` + `NotificationInboxTab` + `useBackgroundJobsFeed`）的单一通知流中，并在终态与持久化通知原地去重接力。
