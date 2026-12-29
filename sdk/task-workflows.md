---
title: 任务上下文、租约与几何工作流
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-29
---

# 任务上下文、租约与几何工作流

| 命名空间 | 能力范围 | 必须保留的关键证据 |
| --- | --- | --- |
| `task_context` | 标注分页、邻帧、Mask 能力、预测候选 | `cursor`、`video_segment_id`、原始 `shape_index` |
| `image_pyramids` | `manifest`、`asset_urls`、`retry` | `generation`、签名 URL 有效期、构建状态 |
| `cross_frame_jobs` | `list`、`create`、`retry_failed` | `AsyncJob` ID、源/目标任务、失败帧 |
| `task_locks` | `acquire`、`heartbeat`、`release` | 当前账号租约、300s TTL |
| `point_cloud` | 点云清单、相机成员、标定历史/修改 | `member version`、`track revision`、标定 revision/digest |
| `scene_tracks` | 时间线、诊断、轨迹命令及兼容接口 | `snapshot_token`、`idempotency_key`、原 `operation_id` |
| `annotation_operations` | 转换、延续、插值、推理、Mask/切片、预测决定 | actor/task 绑定凭据、作用域版本、`fingerprint`、`If-Match` |

## 上下文读取、金字塔与跨帧作业

- **标注与预测**：`annotations.list` 与 `task_context.annotations_page`（`limit` 1–1000，协作视频须传 `video_segment_id`）支持按 `sensor_role`（`camera_*`）筛选单路相机 2D 标注或传 `include_camera_members=True` 一并返回 3D 关联相机成员；`annotations.create` 支持传入 `sensor_role`、`sensor_visibility`、`scene_track_id` 与 `temporal_scope`，`annotations.update` 支持 `sensor_visibility`、`confirm_calibration` 与 `if_match`，`annotations.link_track` 基于 `expected_version` 与 `expected_track_revision` CAS 原地关联/解绑相机 2D 标注与 3D `SceneTrack`。邻帧 UUID 仅作导航不授予权限。预测过滤/排序后仍须按持久化原始 `shape_index` 采纳/驳回（API key 需 `annotations:read`，跨任务返 `404`）。
- **图像金字塔**：`manifest` GET **有副作用**（可能使过期 generation 失效并触发自动构建队列）；`asset_urls` 每次最多 128 项；`retry` 返 202 中的 Celery ID **不是** AsyncJob ID，不能传 `jobs.wait`。
- **跨帧作业**：最多 100 帧、500 个唯一来源标注，支持 `conflict_policy`（`skip_existing` / `overwrite_derived` / `overwrite`）及多模态 `sensor_scope`（`primary` / `camera` / `all`）与 `sensor_role`（`annotation_operations.{propagate,propagate_batch,interpolate_range}` 同构支持）；相同活动请求走服务端 singleflight（无调用方幂等键）；`list`/`retry_failed` 仅当前用户作业。

## 显式任务租约

`task_locks.acquire` / `heartbeat` / `release` 管理当前账号任务锁（TTL **300 秒**；`heartbeat` 返回 `TaskLockHeartbeat` 含 `status` 与 `expire_at`）；服务端同时接受可选请求头 `X-Task-Lock-Token`（传入 `unique_id` UUID 作为编辑窗口围栏令牌，跨窗口接管时返 `409 task_lock_taken_over`，但非数据 CAS 版本）。SDK 不启后台续租线程，也不在写几何前自动加锁。协作视频的 segment lease 与 task lock 独立，不可互代。

## 点云相机成员与标定

- 相机 2D 标注统一经 `annotations` 命名空间读写全部 6 类 2D 矢量几何、独立相机轨迹（`SceneTrackDetail.owner_sensor_role`）与 3D 关联（`annotations.link_track`）；兼容命名空间 `point_cloud.camera_members` 仍保留用于已标定 3D `SceneTrack` 附属 `bbox` 成员的读写（其 `SceneTrack` 须与路径任务属同一实际 scene，软停用同时递增 `member version` 与 `track revision`）。
- **标定修改**：需项目管理权；**同一 DatasetItem 被多项目共用时仅 `super_admin` 可改**。矩阵按行展开：`extrinsic` 16 项、`intrinsic` 9 项、可选 `rect` 16 项（须有限数值）；提交原 expected revision/digest（`409` 重读不自动重发）。

## Scene Track 命令与标注变换

- **Scene Track**：时间线最多 200 连续帧（不可见帧不泄露 `selected_track_present`）；候选 GET 仍需写权限（最多 20 项）。优先用 `preview_command → execute_command`（带 `snapshot_token` + 调用方 `idempotency_key`；回滚用 `revert_command` + 原 `operation_id` + 新幂等键）。旧 `execute_track_operation` 由服务端生成幂等键，不确定时无法安全重放，勿作回退。
- **几何变换与 Mask**：跨帧延续/插值会改源标注轨迹版本，源任务须可编辑（`completed` 须先 `reopen`）；预测采纳/驳回无幂等键。转换 dry-run 计划 token 有效 **10 分钟**（绑定 actor/task），`execute` 须显式确认 `replace`/`lossy`。多 Mask commit 带全作用域 `expected_versions` + `fingerprint`；AI Mask 采纳带原候选 receipt，`refine` 另需 `If-Match`；仅接受已校验的不可变 COCO RLE 内容引用。
