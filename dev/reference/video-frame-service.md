---
title: 视频后端帧服务
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 视频后端帧服务

视频帧服务将长视频的 metadata、chunk、单帧缓存、协作段与 AI 追踪作为后端一等资源暴露，所有派生交付按不可变输出身份（`VideoDerivativeOutput`）核验。

## 资源模型与入口

- 物理视频为 `DatasetItem(file_type="video")`。`VideoDerivativeOutput` 独立保存每次 metadata / frame / chunk 尝试的来源、委派、固定存储位置、租约与 SHA/大小清单，不随业务行级联删除。
- `DatasetItem.video_output_id` 指向活动 metadata generation，`video_building_output_id` 保留在建尝试；完整时间表随 generation 冻结，`VideoFrameIndex` 为同次发布的查询索引。
- `VideoChunk`（chunk 元数据与 key）、`VideoFrameCache`（单帧 WebP/JPEG 缓存）、`VideoSegment`（可分配协作帧段与短 TTL 锁）、`VideoTrackerJob`（交互式追踪状态、范围、prompt、取消标记与待审 `staged_result`，接受前不改标注）。
- 兼容入口 `/api/v1/tasks/{task_id}/video/...`；长期 facade `/api/v1/videos/{dataset_item_id}/...`（服务端须解析出当前用户可见的视频 Task，否则 404）。

## Manifest v2

```http
GET /api/v1/tasks/{task_id}/video/manifest-v2
GET /api/v1/videos/{dataset_item_id}/manifest
```

核心字段：`video_url`（为空，整段原件走独立认证准备与 Range 协议）、`metadata_generation_id`（当前冻结输出 UUID）、`chunks_manifest_url`、`frame_timetable_url`、`frame_service_base`、`chunk_size_frames`、`segments`（旧前端可忽略）。

## Chunk 与 WebCodecs Sample Manifest

```http
GET /api/v1/tasks/{task_id}/video/chunks?from_frame=0&to_frame=120
GET /api/v1/videos/{dataset_item_id}/chunks?from_frame=0&to_frame=120
GET /api/v1/tasks/{task_id}/video/chunks/{chunk_id}
GET /api/v1/videos/{dataset_item_id}/chunks/{chunk_id}
GET /api/v1/videos/{dataset_item_id}/chunks/{chunk_id}/samples
```

对象存储 key：`video-derivatives/objects/{output_id}/chunk.mp4`。

### 状态机与生成模式

<ExcalidrawDiagram
  src="/diagrams/dev/reference/video-chunk-lifecycle.svg"
  alt="视频 chunk 从 pending 进入 ready 或 failed，failed 可通过 retry 重新投递，ready 记录 smart_copy 或 transcode 生成模式"
  caption="Chunk 生成、失败重试与就绪后的生成模式"
/>

| 状态      | 含义与行为                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------------- |
| `pending` | 行刚创建或 retry 后，提交短事务并投递 `generate_video_derivatives`；API 返回 `202` + `Retry-After: 3s`         |
| `ready`   | worker 完成生成（含 `ffprobe` 写 `diagnostics.samples`），返回 signed URL                                      |
| `failed`  | ffmpeg 失败/超时；携带 `error` 字段，可触发 retry                                                              |

- `_ensure_chunk_rows` / `_chunk_out` 按 `{"pending", "ready", "failed"}` 白名单输出（越界视作 `pending`）。实现见 `app/services/video_derivatives.py`、`video_frame_service.py`、`app/workers/media_derivatives.py`。
- **Smart-copy 与回退**：源为 H.264/H.265 且起始帧关键帧对齐时优先 stream copy（`generation_mode="smart_copy"`），失败或不满足条件时回退 H.264 baseline fragmented MP4 重编码（macOS 个人桌面版内嵌 LGPL FFmpeg 不含 `libx264`，使用 OpenH264 编码，见 [ADR-0222](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0222-personal-runtime-dependencies.md)）；响应携带 `diagnostics`（`source_codec`、`output_codec`、`keyframe_aligned`、`start/end_byte_offset`、`smart_copy_eligible`、`fallback_reason`）。
- **相邻块预热（Warmup）**：`VIDEO_CHUNK_WARMUP_LOOKAHEAD`（默认 1，0 关闭）在命中 chunk N 后向后预热 N+1..N+K，仅派发本事务实际新建行与可重试失败行，跳过 ready/pending。并发 INSERT 失败方通过 SAVEPOINT 回读，不重复投递他事务新建行（不保证 DB/broker 原子提交，也不自动恢复遗留孤立 pending）。纯逻辑见 `video_frame_service.warmup_chunk_ids`。

### Sample Manifest（WebCodecs Demux）

worker 用 `ffprobe -show_packets` 写入 `diagnostics["samples"]`、`codec_string`、`width`、`height`，并直接从 `avcC`/`hvcC` box 提取 base64 `description`（含 SPS/PPS）。存在的样本必须精确覆盖冻结帧范围且 offset/size 落在 chunk 内；smart-copy 帧数不符先转码，仍不符则拒绝发布。旧 chunk 无 `samples` 时 `/samples` 返回 `404 samples_not_available`。

```json
{
  "dataset_item_id": "…",
  "chunk_id": 0,
  "codec_string": "avc1.4d001e",
  "width": 1920,
  "height": 1080,
  "samples": [
    { "frame_index": 0, "pts_ms": 0, "duration_ms": 33, "is_keyframe": true, "size_bytes": 45123, "offset_in_chunk": 1024 }
  ]
}
```

- **解码顺序与客户端边界**：`samples` 按解码顺序排列，`frame_index` 按 PTS 展示序 + `start_frame` 推算。前端默认尝试 WebCodecs（可由 `?webcodecs=0`、`localStorage["video.experimental.webcodecs"]=0` 或工作台设置关闭）：`VideoKonvaStage` → `useVideoPreciseFrame`（已校验分片缓存于本地 OPFS `video-chunks-v1`）→ `useVideoChunkDecoder` → `videoDecode.worker.ts`（独立 Worker 内执行 GOP 计划切分、硬解优先 `VideoGopDecoderSession` 与 `ImageBitmap` 零拷贝传输；Worker 不可用或异常时自动回退主线程或原生 `<video>` / 单帧位图；服务端缩略图 `400`/`404` 时亦可由 Worker 低优先级解码 IDR 关键帧供时间轴悬停预览）。`VideoDecoder` 与 Canvas/WebGPU 仅运行在浏览器端；Apple Silicon Chrome 验收经 CDP Media 域核验 `VideoToolboxVideoDecoder`。

## 单帧缓存

```http
GET  /api/v1/tasks/{task_id}/video/frames/{frame_index}?format=webp&w=512
POST /api/v1/tasks/{task_id}/video/frames:prefetch
POST /api/v1/tasks/{task_id}/video/frames:retry
GET  /api/v1/videos/{dataset_item_id}/frames/{frame_index}?format=jpeg&w=320
POST /api/v1/videos/{dataset_item_id}/frames:prefetch
POST /api/v1/videos/{dataset_item_id}/frames:retry
```

对象存储 key：`video-derivatives/objects/{output_id}/frame.{format}`（poster 属 metadata output 的 `poster.webp`，不混用 frame-cache 路径；旧无归属路径不签名）。

- 命中时沿保存位置完整校验 `metadata.json` 与图片再返回 `status="ready"`、signed URL、`output_id`、`sha256`、`byte_size`、`metadata_generation_id`；未命中建独立 output 并返回 202。
- 抽帧与转码分块取毫秒舍入区间下界并保留微秒精度传 FFmpeg，防止起点晚于真实 PTS 导致错帧或末帧失败。
- `frames:retry` 默认重投当前 `width + format` 下最多 500 条 `failed` 行；传 `frame_indices` 且 `force=true` 可重置并强制重建已生成坏缓存（每批 ≤ 500 帧；空列表仍只选失败项）。更新抽帧逻辑后先重启消费 worker 再按需 `force=true` 重建。
- 内部 AI 读帧须显式原件委派；`get_frame_array()` 完整校验当前 output 字节后解码，不按 Item/帧号复用无身份内存数组。

## 失败资产与重试

```http
GET  /api/v1/storage/video-assets/failures
POST /api/v1/storage/video-assets/retry
```

| `asset_type`      | 失败来源                                                   | 重试任务                  |
| ----------------- | ---------------------------------------------------------- | ------------------------- |
| `probe`           | `dataset_items.metadata["video"]["probe_error"]`           | `generate_video_metadata` |
| `poster`          | `dataset_items.metadata["video"]["poster_error"]`          | `generate_video_metadata` |
| `frame_timetable` | `dataset_items.metadata["video"]["frame_timetable_error"]` | `generate_video_metadata` |
| `chunk`           | `video_chunks.status = "failed"`                           | `ensure_video_chunks`     |
| `frame`           | `video_frame_cache.status = "failed"`                      | `extract_video_frames`    |

`probe`/`poster`/`frame_timetable` 共用 metadata 任务；`chunk`/`frame` 重试重置行状态后提交再投递 `media` 队列（派发失败不回滚 `pending`）。chunk 重试清空旧 `generation_mode`/`diagnostics`；frame 重试保留 `frame_index`/`width`/`format`/`storage_key`/`byte_size`。

## Timetable 重建与采样网格

```bash
cd apps/api
uv run python -m app.cli.video.rebuild_timetable --dataset-item-id <uuid>
uv run python -m app.cli.video.rebuild_timetable --dataset-id <uuid> --keep-going
uv run python -m app.cli.video.rebuild_timetable --all --limit 100
```

- 始终从已登记原视频重建新 metadata output（不读 playback 副本），成功才原子替换元数据和索引，未知原件直接拒绝。`--dry-run` 只读已有 owner；`--keep-going` 逐项提交并从保存 UUID 刷新行，有失败仍返回非零退出码。
- **Sparse timetable**：`--sparse-stride <N>`（默认 1 = 全帧）仅持久化「stride 网格 ∪ 所有关键帧 ∪ 首末帧」锚点到 `video_frame_indices`（保护 smart-copy 关键帧对齐）；独立 output 仍保存完整探测时间表。切换 stride 生成新 generation。
- **帧采样网格**：`Project.video_sampling`（`mode: none|fps|step`）只约束标注导航网格，不改 `VideoFrameIndex`，标注 `frame_index` 始终为源帧号。`video_context` 提供 `derive_step(source_fps, sampling)` 与 `derive_sampled_frames(frame_count, step)`（锚定 0）；MOT / KITTI / `yolo-frames-det` 导出按网格重编号。

## Segment 协同

```http
GET  /api/v1/tasks/{task_id}/video/segments
GET  /api/v1/videos/{dataset_item_id}/segments
POST /api/v1/tasks/{task_id}/video/segments/{segment_id}:claim
POST /api/v1/tasks/{task_id}/video/segments/{segment_id}:heartbeat
POST /api/v1/tasks/{task_id}/video/segments/{segment_id}:release
```

首次访问按 `VIDEO_SEGMENT_SIZE_FRAMES` 懒生成 `VideoSegment`（协作单位，与物理 chunk 不要求对齐）。`claim` 绑定 assignee 并加锁（锁未过期时其他非管理员返回 409）；`heartbeat` 续租；`release` 解锁但保留 assignee。

## Tracker Job

```http
POST   /api/v1/tasks/{task_id}/video/tracks/{annotation_id}:propagate
PUT    /api/v1/tasks/{task_id}/video/tracks/{annotation_id}/mask-keyframes/{frame_index}
PATCH  /api/v1/tasks/{task_id}/video/tracks/{annotation_id}/mask-keyframes/{frame_index}
POST   /api/v1/tasks/{task_id}/video/tracks/{annotation_id}/correction-jobs
GET    /api/v1/video-tracker-jobs?project_id=&status=&model_key=&cursor=&limit=
GET    /api/v1/video-tracker-jobs/{job_id}
DELETE /api/v1/video-tracker-jobs/{job_id}
GET    /api/v1/video-tracker-jobs/{job_id}/preview
POST   /api/v1/video-tracker-jobs/{job_id}/accept
POST   /api/v1/video-tracker-jobs/{job_id}/discard
POST   /api/v1/video-tracker-jobs/{job_id}/decisions
```

经 `VideoTrackerJobDispatcher`（`CeleryVideoTrackerJobDispatcher`）向 `gpu` 队列投递 `app.workers.video_tracker.run_video_tracker_job`（仅传 job UUID）。

| `model_key`              | 用途                                                                   |
| ------------------------ | ---------------------------------------------------------------------- |
| `mock_bbox`              | 无 GPU contract adapter，复用输入 bbox 逐帧输出，无需 backend          |
| `sam2_video`             | 种子驱动 SAM2 追踪（源轨迹框或 `prompt.seeds` 点/框、多目标、多帧）    |
| `sam3_video`             | 文本驱动多目标自动发现（必填顶层 `text`、可选 `exemplars`；跨窗 IoU 关联） |
| `sam3_video_interactive` | 种子驱动 SAM3 PVS 追踪（点/框经视频 memory 跨帧传播）                  |

- **能力路由**：`MLBackendService.get_tracker_backend()` 按 `health_meta.capabilities.supported_trackers` 选 backend（项目主后端支持时优先，否则选其他 connected 匹配项）。
- **请求与校验**：`prompt.seeds[]` 按目标组织（`obj_id=1` 主目标，额外目标接受后建新轨迹；点 `[x, y, 1|0]` 正/负点；单帧可用顶层 `bbox`/`points` 简写）。校验 task 可见、`annotation_id` 有效、`from_frame <= to_frame` 在范围内、非管理员须持有覆盖范围的 segment lock、拒绝 polyline 轨迹。完整 wire contract 见 [Inference Protocol v2](/plugins/protocols/inference-v2#22-interactive-predict单图或短交互)。

<ExcalidrawDiagram
  src="/diagrams/shared/video/video-tracker-human-loop.svg"
  alt="视频 AI 追踪从单轨、多轨、无源发现或人工纠错入口，经能力路由和固定实例执行分窗推理，把候选暂存后通过预览、局部决定、版本复核与整批兼容入口进入已接受或已丢弃状态"
  caption="视频追踪的运行事件、持久化候选与人工决策闭环"
/>

- **WS 事件与 DB 状态机**：订阅 `WS /ws/video-tracker-jobs/{job_id}?token=<jwt>`（频道 `video-tracker-job:{job_id}`）接收 `job_started` / `frame_result` / `job_progress` / `job_completed` / `job_failed` / `job_cancelled` / `job_partially_reviewed` / `job_accepted` / `job_discarded`。WS `frame_result` 实例 ID 可能为窗口局部值，真值始终读 HTTP job/preview。

```text
queued -> running -> pending_review -> partially_reviewed -> accepted | discarded
                  -> failed
                  -> cancelled --(tracking 有部分 staged_result)--> partially_reviewed | accepted | discarded
```

- **候选暂存与决策边界**：`staged_result` 存 `{results, grid_step, output_geometry}`（保留 24h 后由每日 GC 清理）。`POST .../decisions` 接受互斥 selector：`instance_ids + from_frame + to_frame` 或 QC 区域 `qc_issue_id + candidate_digest`（accept 做 `current XOR candidate` 仅写 region 差异，reject 仅从 staged 扣 region 差异）；`job_revision`/digest/源版本过期返回 409。`accept`/`discard` 仅作普通 `tracking` 整批兼容入口。接受时同事务锁定全部源 annotation（按 UUID 排序），人工关键帧不被覆盖。详见[视频 AI 追踪架构](../concepts/video-ai-tracking)。
- **人工 Mask 纠错（`job_kind="correction"`）**：保存 `track_id_snapshot` 与 `correction_frame`，冻结源 version/digest、segment lease 与 backend/pool/model；同 task+track 活跃 correction 由 partial unique index 串行化；禁用整批 accept/discard。关键帧 PUT/PATCH 强制 `If-Match` 并按 `task → task edit lock → segment → annotation` 锁序执行；每方向最多执行一个 backend window，seed frame 不进 staged candidate。
- **ML Backend 调用与分窗**：调用 `/predict` 传 `context.type="video_tracker"` 与 `task.file_path=<signed-video-url>`，响应 `result[]` 含 `{frame_index, geometry, confidence, outside, instance_id, primary}`。长区间按 `VIDEO_TRACKER_SAM3_WINDOW_SIZE_FRAMES`（SAM3 系）或 `VIDEO_TRACKER_WINDOW_SIZE_FRAMES`（其他）分窗续种/IoU 关联；置信度低于 `VIDEO_TRACKER_LOW_CONFIDENCE_OUTSIDE_THRESHOLD` 标 `outside`。

## 配置与指标

| 配置                                             | 默认值 | 用途                                                     |
| ------------------------------------------------ | -----: | -------------------------------------------------------- |
| `VIDEO_CHUNK_SIZE_FRAMES`                        |     60 | chunk 帧数                                               |
| `VIDEO_CHUNK_WARMUP_LOOKAHEAD`                   |      1 | 命中 chunk N 后预热 N+1..N+K；0 关闭                     |
| `VIDEO_FRAME_CACHE_TTL_DAYS`                     |     14 | 单帧缓存 TTL                                             |
| `VIDEO_CHUNK_CACHE_TTL_DAYS`                     |     30 | chunk 缓存 TTL                                           |
| `VIDEO_FRAME_MEMORY_CACHE_ITEMS`                 |     64 | 进程内 frame array LRU 上限                              |
| `VIDEO_SEGMENT_SIZE_FRAMES`                      |  18000 | 协作 segment 帧数                                        |
| `VIDEO_SEGMENT_LOCK_TTL_SECONDS`                 |    300 | segment lock 心跳 TTL                                    |
| `VIDEO_TRACKER_WINDOW_SIZE_FRAMES`               |    300 | tracker 单次调用最大窗口帧数                             |
| `VIDEO_TRACKER_SAM3_WINDOW_SIZE_FRAMES`          |     16 | SAM3 文本 / PVS tracker 单次调用最大窗口帧数             |
| `VIDEO_TRACKER_LOW_CONFIDENCE_OUTSIDE_THRESHOLD` |   0.15 | 低置信度写 `outside` 阈值                                |

- **Celery route**：`app.workers.video_tracker.run_video_tracker_job` → `gpu` 队列（开发环境 worker 须订阅 `gpu`；修改 `workers/media.py` 或 `workers/video_tracker.py` 后必须重启 worker）。
- **Prometheus 指标**：`video_chunk_requests_total{status}`、`video_chunk_generation_seconds{outcome}`、`video_frame_cache_total{result,format}`、`video_frame_extraction_seconds{outcome,format}`、`video_frame_asset_bytes{asset_type}`、`mask_ai_correction_jobs{status}`、`mask_ai_correction_oldest_age_seconds{status}`、`mask_ai_staged_mask_references{job_kind}`、`mask_ai_accept_decisions{state}`、`mask_ai_backend_inference_total{service,model_role,operation,fallback_reason,candidate_count,outcome}`。
