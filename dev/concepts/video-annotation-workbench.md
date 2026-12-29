---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-21
---

# 视频标注工作台

视频工作台复用 Workbench Shell、任务锁、离线队列、评论、审核与导出入口；`video_track_*` 单条 annotation 保存对象轨迹与 compact keyframes（插值仅前端视图计算不落库），单帧 `video_*` 为一等标注。

## 媒体元数据、Manifest 与帧服务接口

视频入库后由 `app.workers.media.generate_video_metadata`（`ffprobe` + `ffmpeg`）写入 `dataset_items.metadata["video"]`（`duration_ms`、`fps`、`frame_count`、`width`/`height`、`codec`、`playback_path`/`playback_codec`、`poster_frame_path`、`frame_timetable_frame_count` 及 `*_error`）并将 poster 写回 `thumbnail_path`；失败项在 `/storage`「视频资产失败」面板按需重试。

- **Manifest**：`GET /tasks/{task_id}/video/manifest` 返回 `video_url`（优先 H.264 `playback_path`）、`poster_url`、`metadata`、`expires_in`（非视频任务返 `400`）。
- **帧时间表**：`GET /api/v1/tasks/{task_id}/video/frame-timetable?from=0&to=120` 返回 `source: "ffprobe"` 与精确 `pts_ms`/`is_keyframe`/`pict_type`/`byte_offset`（无时间表时返 `source: "estimated"`，前端按 `fps` 估算降级）。
- **单帧预览与预取**：`GET /api/v1/tasks/{task_id}/video/frames/{frame_index}?format=webp&w=320` 与 `POST .../frames:prefetch` 仅供时间轴 hover preview 与关键帧/书签/loop 边界轻量预取；服务端缩略图返回 `400`/`404` 时，`useVideoFramePreview` 自动降级调用解码 Worker 低优先级解码就近 IDR 关键帧作为本地悬停预览（自动回收 `blob:` URL，不阻断播放）。

## 诊断快照与性能回归

- `window.__videoFrameClockDiagnostics`（seek 次数、stale 回调、long task、frame-ready source）与 `window.__videoWorkbenchDiagnostics`（帧号、fps、播放速率、对象密度、WebCodecs 状态/回退原因、缓存命中，更新上限 `5 Hz`）。`BugReportDrawer` 提交时自动附带脱敏快照并回填 `task_id`。
- 性能回归命令（详见[视频工作台性能回归](/dev/how-to/video-workbench-performance-regression)）：

```bash
pnpm --filter web video:bench -- --dry-run
pnpm --filter web video:bench
```

## 视频 Annotation Schema 与内容端点

| 类型 | 时间语义 | 核心能力与格式要点 |
| :--- | :--- | :--- |
| `video_bbox` / `video_rotated_bbox` | 单帧框 | `frame_index` + 归一化坐标（旋转框含 `cx/cy/w/h/angle`），可聚合为轨迹 |
| `video_polygon` / `video_polyline` / `video_keypoint` | 单帧点集/关键点 | 顶点变形或按 `keypoint_schema` 绘制 |
| `video_mask` | 单帧 RLE | `frame_index` + `coco_rle_ref`（无 `track_id`），alpha 像素命中 |
| `video_track_bbox` | bbox compact 轨迹 | `track_id`（只读）、`semantic_label`、`outside[{from,to,source}]`、`keyframes[{frame_index,bbox,source,occluded}]`；完整编辑/组合/转换/AI 追踪 |
| `video_track_polygon` / `video_track_polyline` | 点集 compact 轨迹 | 同 `track_id`/`outside`/`keyframes[]` 外壳，存 `points` |
| `video_track_mask` | RLE compact 轨迹 | 关键帧存 `coco_rle_ref`，最近关键帧保持（等距取早帧）、`outside` 优先，支持 DAVIS/COCO 导出 |

- **语义约定**：`outside` 闭区间表示目标消失（优先级最高，阻断插值、渲染、导出与转换；旧 `absent=true` 已迁移）；`occluded=true` 表示存在但被遮挡（虚线显示，不阻断插值）；`track_number`（`1..N`）按首关键帧升序 + `track_id` 字典序确定性派生不持久化。
- **Mask 内容端点**：`POST /tasks/{id}/mask-content`（校验后返不可变引用）、`GET /annotations/{id}/mask-content[/{frame_index}]`（带 ETag）、`GET /video-tracker-jobs/{job_id}/mask-content/{sha256}`。

## 轨迹转换、组合与导出

- **Track 转独立框**：`POST /api/v1/tasks/{task_id}/annotations/{annotation_id}/video/convert-to-bboxes`
  - 参数：`operation`（`copy` | `split`）、`scope`（`frame` | `track`）、`frame_index`、`frame_mode`（`keyframes` | `all_frames`）。`outside` 帧不生成；单次上限 `5,000` 框。
- **Track 组合**：`POST /api/v1/tasks/{task_id}/annotations/video/track-compositions`
  - `aggregate_bboxes`（同任务同类每帧至多一框，`delete_sources` 默认 `true`）；`split_track`（可见切点拆前后两段）；`merge_tracks`（不重叠同类轨迹，gap 写 `outside`）；`join_tracks`（同上，`gap_mode` 选 `interpolate`（默认）或 `outside`）。响应返回 `updated/created/deleted` 供前端组成 undo/redo batch。
- **AI 追踪候选与 PVS 种子**：`useVideoTrackerJobs` 独立管理 job 级 `staged_result` 候选（accept 后才 invalidate annotation query，详见[视频 AI 追踪架构](./video-ai-tracking)）；`useTrackerSeedCollection` + 纯函数 `trackerSeedPrompts` 按 `obj → frame` 确定性排序多帧 prompts 保证幂等键稳定。
- **导出**：`GET /projects/{id}[/batches/{bid}]/export?format=coco&video_frame_mode=keyframes|all_frames` 输出 `export_type: "video_tracks"` JSON；视频检测训练集用 `targets=yolo-frames-det`（图片格式 `yolo-det/obb/seg/voc` 返 `400`）。支持按连续 Segment 或源帧闭区间部分范围导出（入队前固化 `from_frame`/`to_frame`，沿全局采样网格过滤防相位漂移）。

## 前端分层渲染、WebGPU 叠加与精确帧解码

视频与图片共用 `react-konva` 交互层（[ADR-0041](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0041-workbench-konva-layered-stage-architecture.md)）、[统一 WebGPU 渲染架构](./unified-webgpu-rendering)（[ADR-0219](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0219-dual-domain-webgpu-topology-and-zero-readback-3d.md)）与 `stage/shared/viewport/` 视口原语：

| 层 | 文件 | 职责 |
| :--- | :--- | :--- |
| native video | `VideoKonvaStage.tsx`（`<video>`） | 普通播放态直接由浏览器合成器呈现原片与 CSS 滤镜，零应用层整帧纹理上传 |
| gpu underlay | `VideoGpuUnderlay.tsx` / `workbenchRender.worker.ts` / `clahePipeline.ts` / `VectorMaskGpuPass.ts` / `GpuR32UintPicker` / `webgl2ClaheFallback.ts` | 普通播放态与精准寻帧由 `2d-media` 域渲染 Worker 承接（普通播放 `overlayOnly: true` 仅叠加透明矢量与位打包掩码；精准寻帧经 `MessageChannel` 直收 `VideoFrame` 并按五元组版本协议确认呈现）；开启 Gamma/CLAHE 的连续播放保留主线程 `HTMLVideoElement` 路径直连 `GPUExternalTexture` 实时增强（不引入逐帧拷贝）。通过 `startingPickId` 承接 `packedMasks.nextPickId` 消除掩码与矢量拾取冲突并接入 `GpuR32UintPicker`（播放态 `0` 次全图 `prepareHover` 读回，暂停稳定 100 ms 后预热）；无硬件 WebGPU、软件适配器或 Worker/设备异常时通过递增 `canvasKey` 重建干净画布并自动回退至 `WebGl2ClaheFallbackRenderer` 或 Konva |
| media fallback | `VideoKonvaMediaLayer.tsx` | 仅在无 GPU 底图呈现时绘暂停位图，并继续供 `captureCurrentFrameJpeg` 使用 |
| track | `VideoKonvaTracksLayer.tsx` / `VideoKonvaTrackShape.tsx` | 未走 GPU 叠加或活动编辑中的几何、轨迹线与关键帧圆点 |
| overlay / issue | `VideoKonvaOverlayLayer.tsx` / `VideoKonvaIssueLayer.tsx` | 标签、草稿与按帧显隐的 pixel-anchored issue 图钉 |
| interaction | `VideoKonvaInteractionLayer.tsx` | 8 向 resize、顶点编辑与绘制预览 |

- **播放期主线程瘦身**：`videoFrameViews.ts` 以 `WeakMap` 按 `annotations` 引用缓存分类型轨迹数组与 `deriveTrackNumber` 结果，消除 30 Hz 播放期重复过滤排序与 O(N²) 查表；`VideoKonvaStage.tsx` 同步记忆化 `annotationById` 与掩码子集；隐藏或收起的 `VideoTrackPanel` 停止逐帧列表计算，重新可见后立即同步当前帧。
- **独立 Worker WebCodecs GOP 解码与 OPFS 分片缓存（`stage/videoDecode.worker.ts` + `videoDecodeWorkerClient.ts` + `useVideoPreciseFrame`）**：分片校验（`assetTransport.ts`，在非安全 HTTP 上下文自动回退内置 FIPS 180-4 SHA-256）、`buildGopPlan` 样本切分、`VideoGopDecoderSession` 与 `VideoFrame` 输出运行在独立 Worker；硬件 WebGPU Worker 模式下经 `MessageChannel` 直接将 `VideoFrame` 零拷贝移交 `workbenchRender.worker.ts`（每目标至多 1 个在途 + 1 个待提交帧的有界背压与确定性释放），回退模式下移交主线程或原生 `<video>`。已校验分片持久化至本地 OPFS（`video-chunks-v1`）并将分片 RAM 与位图 VRAM 纳入 `workbenchMediaBudget`；同 GOP 增量推进，后退/跨 GOP/切题重建 decoder，仅 GOP 尾调 `flush()`（超时 `5s`）并排空 reset。
- **交互与时间轴（`VideoPlaybackOverlay`）**：`videoStageMode.ts` 在 `draw`/`drag`/`resize` 期间拦截播放 tick；J/K/L 支持 `0.25x–4x` 变速与反向步进；`Shift+drag` 建会话级 loop region（与书签、最近 `50` 条跳转历史存 `sessionStorage`）；review 模式支持 `raw`/`final`/`diff` 切换；前端软质检提示间隔过大/极小框/高重叠（不阻断保存）。
- **快捷键、历史与离线**：`Space`（播放/平移）、`J/K/L`、`V/B/T/P`、`←/→`（网格步进）、`Shift+←/→`（源帧 ±1）、`,/.`（上下关键帧）、`Home/End`、`Ctrl+M`（书签）、`Ctrl+[/]`（跳转历史）、`Alt+L`（清 loop）、`Delete`/`Ctrl+Delete`、`Tab`、`1–9/0`（改类/切类）。单个关键帧修改入 `videoKeyframe` 撤销命令；断网/5xx 进 `useWorkbenchOfflineQueue` 顺序重放，`409` 冲突开 `ConflictModal`。
