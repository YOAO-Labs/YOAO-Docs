---
title: 视频派生媒体
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# 视频派生媒体

`/tasks/{task_id}/video/...` 与 `/videos/{dataset_item_id}/...` 共用派生合同，适用于直接关联 `DatasetItem` 的托管视频（整段原件播放走[认证准备与范围读取](./verified-content#视频原件准备与范围读取)）。读取沿用 Task 可见性（不增 `annotations:read`），帧重试需写权限；后台作业冻结 Task、原凭据与准确来源并在执行期重检权限。

## 元数据、时序与故障重试

- **故障排查与重试**：`GET /api/v1/storage/video-assets/failures`（`limit` 1–200，默认 50）列出失败/失配的 `metadata`/`chunk`/`frame`；`POST /api/v1/storage/video-assets/retry` 返 `202`（`job_id`/`asset_type`/`dataset_item_id`/`status`：`queued` 或 `dispatch_pending`，`kind=video_asset_retry`，查 `GET /api/v1/async-jobs/{job_id}`，不支持通用取消/失败预测重试）。缺可信元数据时先准备元数据并返 `503 video_metadata_preparing`（不登记目标资产任务）。
- **生成代次与重试退避**：manifest 返回 `metadata_generation_id`（`video_url`/`fallback_video_url` 为空）；未登记旧派生触发新 metadata 并返 `503 video_metadata_preparing`。浏览器遇短锁 `409 content_busy` / `storage_original_busy` / `storage_maintenance_busy` 最多重试 3 次（200/400/600ms），其余错误不自动重试。
- **帧时间表**：`GET .../frame-timetable?expected_metadata_generation_id=<uuid>` 代次不符返 `409`；元数据、活动指针与时序索引同事务提交。

## 帧、分块与样本校验

- Ready DTO 含 `output_id`、小写 `sha256`、`byte_size` 与 `metadata_generation_id`（pending 返 `202`）。
- `GET .../chunks/{chunk_id}/samples?expected_output_id=<uuid>` 输出不符返 `409`，无可用样本返 `404`。客户端须同时核验清单、样本与下载字节的 `output_id`/`generation`/`sha256`，不得仅按 Item + 帧号做缓存键。

## 生成预算与回收

- **硬预算**：原件 ≤ 512 MiB（并发 2 份暂存，复制期限 300s）；单派生对象 ≤ 2 GiB；结果 JSON ≤ 64 MiB；时间表/packet ≤ 100 万条；租约固定 **1800s 不续约**。独占 PUT + 回读 SHA + 短事务 CAS 发布；转码副本不作抽帧输入。
- **安全回收**：新对象位于 `video-derivatives/objects/{output_id}/`；已发布输出自退役起保留至少 **1 小时**护持已签 URL，仅无在用操作时按保存位置精确删除。未知进程关闭保留 `StorageOperation` 与 `anno-video-derived-{output_id}-...` 临时目录，详见[视频帧服务 Runbook](../../ops/runbooks/video-frame-service)。`media-cache` 新落点切换见[媒体缓存用途切换](./storage-locations#媒体缓存用途切换)，存量迁移见[对象存储迁移与切换](/ops/deploy/storage-migration-inventory)。
