---
title: Runbook：视频帧服务
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# Runbook：视频帧服务

## 归属边界与错误码

物理责任位于 `video_derivative_outputs`（接口合同见[视频派生媒体](../../api/guides/video-derivatives)）：
- `video_metadata_preparing`（503）：查 `video_building_output_id`、output 状态 / 租约与 `media` worker。
- `video_metadata_changed` / `video_derivative_generation_changed`（409）：客户端重取清单，禁混用旧 samples 与新 chunk。
- 租约固定 1800s；关闭不确定时保留 `StorageOperation` 与 `anno-video-derived-{output_id}-...` 目录逐项查进程 / FD，禁删账本。常规 GC 仅处理已知 owner，`retiring` 至少等 1 小时。

## 快速诊断

```bash
docker logs ai-annotation-platform-celery-worker-1 --tail 100
docker logs ai-annotation-platform-celery-worker-gpu-1 --tail 100
docker exec ai-annotation-platform-redis-1 redis-cli llen media
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT status, count(*) FROM video_chunks GROUP BY status;"
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT status, count(*) FROM video_frame_cache GROUP BY status;"
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT status, count(*) FROM video_segments GROUP BY status;"
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT status, count(*) FROM video_tracker_jobs GROUP BY status;"
```

## WebCodecs 精确帧排查

精确帧运行于浏览器客户端（与服务端 GPU 无关），按 BUG 快照 `window.__videoWorkbenchDiagnostics.preciseFrame` 依次核对：
1. 浏览器能力与 secure context（`localhost`/`https`，缺 `VideoDecoder` 为 `supported=false`）。
2. `GET /api/v1/tasks/{id}/video/manifest-v2`（`dataset_item_id` / `chunk_size_frames` 非空）。
3. `video_chunks` 状态与 `GET /api/v1/videos/{dataset_item_id}/chunks/{chunk_id}/samples`（含 keyframe、`codec_string` 与 base64 `description`）。
4. 预签名 URL / CORS（首次 403 自动刷新重试，二次 403 进 `chunk_fetch_failed`）。
5. 解码器支持（`prefer-hardware` 不支持时回退默认，双败进 `codec_unsupported`）与阶段耗时（`lastQueueMs / lastCodecMs / lastBitmapMs / lastPaintMs / lastVisibleMs`）。
6. 紧急关闭精确解码回退原生 `<video>`：`localStorage.setItem('video.experimental.webcodecs', '0')` 后刷新。

## Chunk、单帧缓存、时间表与对象存储空间

```bash
# 验证 ffmpeg 与查最近 chunk / 失败帧诊断
docker exec ai-annotation-platform-celery-worker-1 ffmpeg -version
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT chunk_id, generation_mode, diagnostics, error FROM video_chunks ORDER BY updated_at DESC LIMIT 20;"
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT frame_index, width, format, error FROM video_frame_cache WHERE status='failed' ORDER BY updated_at DESC LIMIT 20;"

# 重投失败帧或强制刷新指定帧
curl -X POST "$API/api/v1/tasks/$TASK_ID/video/frames:retry" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"width":512,"format":"webp"}'
curl -X POST "$API/api/v1/videos/$DATASET_ITEM_ID/frames:retry" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"frame_indices":[0,30,60],"width":512,"format":"webp","force":true}'

# 检查与重建帧时间表（B1）
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT count(*) FROM video_frame_indices WHERE dataset_item_id = '<dataset_item_id>';"
cd apps/api && uv run python -m app.cli.video.rebuild_timetable --dataset-item-id <dataset_item_id>
# 整数据集批量重建：--dataset-id <dataset_id> --keep-going
```

- Smart-copy 常见 fallback：`unsupported_codec`（非 H.264/H.265 转码；桌面端 macOS/Windows LGPL FFmpeg 构建自动使用 OpenH264 编码）、`missing_start_frame_timetable`（先重建时间表）、`start_frame_not_keyframe`、`smart_copy_failed`。
- **保留视频抽帧与预标采样优化**：受管 `VideoInputExecutor` 现对同一视频维护本地受验缓存并校验指纹，避免每帧重复从对象存储下载与全量 SHA-256 校验；单帧与分段抽帧优先通过数据包关键帧索引快速定位（`-ss` 配合 `-copyts` 及精确 PTS 窗口筛选，条件不满足或出现解码告警时自动回退线性帧号解码）。视频预标受理时按每个视频的源帧率冻结采样步长，重试沿用原采样计划；逐帧预标任务（`predict_video_segment`）遇可重试 GPU 503 准入错误会自动有界退避重试。
- 改 `apps/api/app/workers/media.py` 后 `docker compose restart celery-worker`；改依赖 / Dockerfile 须 `build` + `up -d`。
- 对象存储（RustFS / MinIO）空间增长：查 `docker logs ai-annotation-platform-celery-beat-1 --tail 100`，按需调低 `VIDEO_FRAME_CACHE_TTL_DAYS=7` / `VIDEO_CHUNK_CACHE_TTL_DAYS=14` 并 `docker compose up -d celery-worker celery-beat`。

## Segment 锁与 Tracker Job 排障

```bash
# 查看活跃 segment 锁
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT id, dataset_item_id, segment_index, assignee_id, locked_by, lock_expires_at FROM video_segments WHERE locked_by IS NOT NULL ORDER BY lock_expires_at DESC LIMIT 20;"

# 查看最近 tracker jobs 与推理插件状态
docker exec ai-annotation-platform-postgres-1 psql -U user -d annotation -c \
  "SELECT id, task_id, annotation_id, job_kind, status, model_key, from_frame, to_frame, revision, cancel_requested_at, error_message, staged_result IS NOT NULL AS has_candidate FROM video_tracker_jobs ORDER BY created_at DESC LIMIT 20;"
docker compose ps celery-worker-gpu
# 若推理插件由部署器托管容器运行，检查对应插件容器日志（独立 uv 进程查 <state-root>/uv-<id>/logs/plugin.log）
docker ps --filter "name=yoao-plugin"
```

- **常见错误码与处置**：
  - `409` 创建失败：未持覆盖范围的 segment lock（先 claim）；`400`：越界 / 跨 segment。
  - 长期 `queued`：检查 `celery-worker-gpu` 是否订阅 `gpu` 队列。
  - `Unsupported tracker model`：项目启用 backend 未在 `/setup.supported_trackers` 声明该 `model_key`。
  - `correction_job_active` / `source_version_conflict` / `segment_lease_changed` / `correction_requires_local_decision`：先处理或取消同轨活跃纠错、刷新源版本、重 claim segment 或走局部 decision API。
  - `mask_prompt_unsupported` / `tracker_window_capability_missing`：仅用户显式确认后可降级 bbox seed 或缩小窗口。
  - 待审候选完成起 24h 后由每日 Raster Mask GC 清空（`pending_review`/`partially_reviewed` 转 `discarded`，不可恢复）。
- **GPU OOM 缓解**：调低 `.env` 的 `VIDEO_TRACKER_WINDOW_SIZE_FRAMES=120`、`VIDEO_TRACKER_SAM3_WINDOW_SIZE_FRAMES=8` 并重建 / `docker compose restart celery-worker-gpu`；backend 侧降低 `SAM_VARIANT` 或 `extra_params.max_concurrency`。
- **WS 事件缺失**：订阅 `ws "$API_WS/ws/video-tracker-jobs/$JOB_ID?token=$TOKEN"`，核对 API 与 worker 共用同一 `REDIS_URL`，查 `video tracker event publish failed`。

## 核心指标与告警

关注 `video_frame_cache_total`、`video_chunk_generation_seconds`、`video_frame_asset_bytes`、`celery_queue_length{queue="media"}` 及 `mask_ai_*`（告警：`MaskAIFailureRateHigh`、`MaskAIConflictRateHigh`、`VideoCorrection{QueuedTooLong,RunningStuck,ReviewBacklog}`、`MaskAIExpiredDecisionBacklog`、`MaskAIObservabilityMetricMissing`）。

相关：[视频后端帧服务](/dev/reference/video-frame-service) · [视频 AI 追踪架构](/dev/concepts/video-ai-tracking) · [Video Tracker Jobs API](/api/guides/video-tracker-jobs) · [Celery Worker 卡死](/ops/runbooks/celery-worker-stuck)
