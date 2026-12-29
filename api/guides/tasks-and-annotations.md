---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 任务与标注

## 任务模型与文件入口

`tasks` 表每行对应一条待标数据（图片 / 视频 / 点云等），状态流转为 `uploading`（直传占位）→ `pending / in_progress / review / completed / rejected`。批次操作历史经 `GET /api/v1/projects/{project_id}/batches/{batch_id}/audit-logs`（纯 Keyset 游标分页：`limit` 默认 50，1–200；`cursor`、`include_total`；返回 `{items, next_cursor, has_more, total}`）倒序分页。

### 独立任务原件上传与场景入口

低层直传两步接口（平台图像导入向导与 SDK 优先走数据集导入）：

| 端点 | 准入（API Key scope） | 行为与结果 |
| --- | --- | --- |
| `POST /api/v1/files/upload-init` | 项目管理者（`tasks:write`） | 提交 `project_id`、`file_name`（相对路径 ≤500 字符，拒 `..`/绝对路径/控制字符）、`content_type` → 返回 `task_id`、暂存区 `upload_url`、`expires_in=900` |
| `POST /api/v1/files/upload-complete/{task_id}` | 同一上传发起者与凭据类型 + 项目管理者（`tasks:write`） | 单文件 ≤5 GiB；完整核对 SHA-256 与大小、条件创建最终对象并回读后转 `pending` |
| `GET /api/v1/files/tasks/{task_id}/original-identity` | 当前任务可见性 | 返回 `owner_kind=task_original` / `task_original_id`、摘要、大小与认证下载路径（旧 `/file-url` 返回 `409 original_requires_authenticated_download`） |
| `POST /api/v1/files/projects/{project_id}/backfill-thumbnails` | 项目管理者 | 返回 `202` 与 Image owner 作业 UUID（支持 UUID `Idempotency-Key`），受理不代表已完成 |
| `GET / PATCH /api/v1/scenes` | 读：`datasets:read`；写：`project_admin`/`super_admin` | 列表、详情、`/trajectory`；PATCH 显式 null 不修改，空 `source_metadata` 可清空（无 CAS）。见[文件上传与场景](/sdk/files-and-scenes) |

- 最终对象归属存独立记录（不随删除 Task/Project 自动物理删除）；图片认证读取另受 64 MiB 与解码预算限制（见[严格图片读取](./verified-content.md#图片任务)）。
- 独立任务原件、持久 RLE、评论附件与指南图片的新分配走 `annotations` 用途绑定（见[标注文件用途切换](./storage-locations.md#标注文件用途切换)）。
- **数据集筛选任务**：`GET /api/v1/tasks` 供项目管理者传入 `dataset_id`（已关联当前项目）与可选 `dataset_filter`（≤2000 字符 JSON，`datasets:read`），非法 `422`、失效 `404`，过滤先于分页与首页计数。

## Mask 质检批量修复

- **两步执行**：`POST /projects/{project_id}/mask-qc/repairs:dry-run` 返回短期 receipt 与冻结计划摘要 → `POST /projects/{project_id}/mask-qc/repairs` 提交两者执行。
- **恢复与回滚**：`POST /mask-qc/repairs/{repair_id}/resume` 跳过已完成分片续跑（不重选原图 / 源标注 / 模型）；`POST /mask-qc/repairs/{repair_id}/rollback` 须携带当前 `result_digest`，支持保留期内 `completed / partial / rollback_failed`，按片检查点回滚且不覆盖新版本冲突。
- **托管与原地引用**：均支持确定性修复（不要求 AI 开关）与 `rerun_local_sam`（需 AI 开关与 native mask 写闸；引用视频 / Tracker 保持受限）。托管请求需 `annotations:write`，引用请求需 `tasks:read + annotations:read + annotations:write` 且 Worker 须具自身节点读取锚点。旧缺原件证明记录返回 `409 repair_original_requires_new_plan`。
- **候选审阅**：SAM 候选经 `GET /tasks/{task_id}/predictions/{prediction_id}/mask-content/{shape_index}` 与既有 accept/reject 审阅；采纳重核已提交单元、摘要、原标注与当前严格原图（重复 `409`），驳回不读原图。详见 [Mask 笔刷](../../user-guide/workbench/mask-brush.md)。

## 领取、保存标注、送审与任务锁

- **续期任务锁与编辑窗口围栏头**：`POST /api/v1/tasks/{task_id}/lock/heartbeat` 成功时返回 `{"status":"renewed","expire_at":"2026-12-20T12:05:00Z"}`，找不到当前用户的锁时返回 `404`。工作台客户端可在 `POST/DELETE /tasks/:id/lock`、`POST /tasks/:id/lock/heartbeat`、`POST/PATCH/DELETE /tasks/:id/annotations*` 与 `POST /tasks/:id/submit` 携带可选请求头 `X-Task-Lock-Token`（传入加锁返回的 `unique_id` UUID），若同账号在其他窗口已接管该任务锁则返回 `409 {"reason": "task_lock_taken_over"}`（被他人持有返 `409 {"reason": "task_locked_by_other"}`，非法头格式返 `400 invalid_task_lock_token`）。`POST /tasks/:id/submit` 另支持可选 `X-Task-Expected-Version`（≥ 1 整数，非法返 `400 invalid_expected_version`）校验任务修订未漂移。
- **领取下一个**：`GET /api/v1/tasks/next?project_id=...&batch_id=...` 优先复用当前账号任务；进工作台后须显式持锁（`POST /tasks/:id/lock` 续锁，`DELETE /tasks/:id/lock` 释放，过期由后台回收，见[任务锁](../../dev/concepts/task-locking)与 [ADR 0005](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0005-task-lock-and-review-matrix.md)）。
- **读取与保存标注**：
  - `GET /api/v1/tasks/:id/annotations` 与 `/annotations/page`：支持可选 `video_segment_id`、`sensor_role`（`^camera_.+`，按单路相机筛选 2D 标注）与 `include_camera_members`（默认 `false`，置 `true` 时一并返回关联 3D 轨迹的相机 2D 成员）。
  - `POST /api/v1/tasks/:id/annotations`（返回 `201`）：支持可选 `Idempotency-Key`（1–128 字符，同任务 / 账号 / 键 / 内容返回首次结果，换内容 `409 idempotency_conflict`），以及场景时序与多模态字段 `temporal_scope`（`frame|track`）、`track_id`、`sensor_role`（`camera_*`，支持 6 类 2D 矢量几何）、`sensor_visibility`（`visible|occluded|truncated|unknown`）与 `scene_track_id`；每次写入重检账号、可见性、归属与可编辑状态。
  - `PATCH /api/v1/tasks/:id/annotations/:annotation_id`：除几何、类别、属性与显隐/锁定外，相机 2D 标注支持更新 `sensor_visibility` 及 `confirm_calibration: true`（在标定修订更新后确认对齐当前标定）。
  - `POST /api/v1/tasks/:id/annotations/:annotation_id/link-track`（`annotations:write`）：提交 `{target_scene_track_id, expected_version, expected_track_revision?}`，通过乐观锁 CAS 将独立相机 2D 标注关联至同任务可见的 3D `SceneTrack`，或传 `target_scene_track_id: null` 解绑为独立 2D 标注。
- **送审**：`POST /api/v1/tasks/:id/submit` 送审并释放当前锁（短暂等待同批原件读取结束，冲突返回 `409`）。
- **选中框二次推理**：`POST /api/v1/tasks/:id/annotations/:annotation_id/secondary-inference` 仅项目管理者或具 `annotation.write` 的标注员可用（`annotations:write`，审核员 `403`）。按 canonical 原件裁 ROI（≥32px，一层子标注深度，保护人工属性），临时裁剪登记为 `secondary_inference`，不创建 Prediction / AsyncJob；期间源图或父标注变化返回 `409`。

## 任务讨论、问题线程与通知

```http
GET /api/v1/tasks/:id/discussion/page?scope=all&limit=50          # scope: all|task|annotation (≤200)
GET /api/v1/tasks/:id/discussion/annotation-counts                # { "counts": { "<ann_uuid>": 3 } }
GET /api/v1/feedbacks?project_id=…&task_id=…&kind=issue&root_only=true&include_counts=true&status=open
GET /api/v1/feedbacks/:root_id/thread?limit=50
```

- **讨论汇总**：仅合并 `annotation_comment`（原标注评论）与 `feedback`（`kind=comment`、`anchor_type=task`、无父记录），按 `(created_at, source, id)` 降序游标分页（游标 ≤2048 字符，跨查询 `400`），不含反馈镜像 / 回复 / BUG。
- **原标注评论**：`POST /annotations/:id/comments`、`PATCH / DELETE /comments/:id`（作者或项目管理者可改删，审核员身份不授予修改他人评论权）。创建时同事务写独立反馈镜像，后续双方编辑不双向同步。
- **原生任务留言**：`POST /feedbacks` 支持图片任务 `canvas_drawing`（归一化非空笔触，可仅绘图无正文）与全媒体 `mentions`（`userId/displayName/offset/length`，仅限根任务留言）；`PATCH /feedbacks/:id` 仅改正文且未传 `mentions` 时清空旧提及，编辑不重发提及通知。
- **标注评论附件**：单文件 ≤20 MiB（允许空文件与通用 MIME）。
  - 上传：`POST /annotations/:annotation_id/comment-attachments/upload?file_name=...`（Bearer + 原字节请求体）→ `{storageKey, fileName, mimeType, size}`，须在创建评论时由同一上传者在同一活动标注上首次绑定。旧 `upload-init` 已停用（返回 `409 comment_attachment_upload_init_retired`）。
  - 下载：`GET /annotations/:annotation_id/comment-attachments/download?key=...`（Bearer，直返完整核验字节 + `private, no-store`）。保留 90 天（评论删除后停下载并按 7 天宽限与 90 天取较早清理；超期 `410`）。
- **问题线程与权限**：`include_counts=true` 返回 `status_counts.{open,resolved,wont_fix}`；`POST /feedbacks/:root_id/replies` 提交纯文本回复。非作者审核员仅可改 `status`，混入其他字段（含显式 `null`）整体返回 `403`。`severity=blocker` 不改变送审规则。
- **讨论通知**：`feedback.reply_created`、`feedback.status_changed`、`feedback.comment_mentioned`、`annotation.comment_mentioned` 与业务同事务提交后再尽力推送 WS，载荷含 `project_id/task_id/source/actor_name` 不含正文。
- **通知偏好**：`GET / PUT /api/v1/notification-preferences` 管理 `in_app`（默认 `true`）与 `toast`（有效值；`email` 保留固定 `false`）。PUT 按 JSONB `channels || patch` 原子合并，至少传其一（非 null），成功后发布 `notifications.sync reason=preferences`。

## 视频章节与视频问题反馈

### 视频章节

`GET / POST / PATCH / DELETE /api/v1/videos/:dataset_item_id/chapters[/:chapter_id]` 归素材级管理：可读对应视频任务即可读，写操作限真实项目管理者（`201/200/204`）。`end_frame >= start_frame >= 0`，同素材重复起止帧 `409`；`frame_step ≥ 1`、`source=manual|sampled` 存于原 JSONB，不影响 `video_segments`。

### 视频问题反馈

`POST /api/v1/feedbacks` 复用像素锚点（`anchor_type: "pixel"`、`anchor_position.frame` 为 0 基源帧、`x/y` ∈ [0,1]），视频任务可选附 `anchor_position.video_context`（`schema_version: 1`）：

| 字段 | 约束 |
| --- | --- |
| `track_id` | 可选字符串 |
| `annotation_version` | ≥1 整数，须同时提供顶层 `annotation_id` |
| `frame_range` | `{from_frame, to_frame}` 0 基闭区间，含 `frame` 且 ≤ 最后一帧 |
| `viewport` | `{center_x, center_y, zoom}`，`zoom > 0` 有限数 |
| `timeline_window` | `{from, to}` 允许分数帧，`from ≤ to` 且在视频范围内 |

拒绝未知字段、非有限数与不完整子对象；媒体元数据未就绪返回 `503`。SDK：`client.feedbacks.{create,list}()`。

## 视频任务与原生 Mask 引用

- **视频元数据与帧时间表**：`GET /api/v1/tasks/:id` 返回 `video_metadata`；`GET /api/v1/tasks/:id/video/manifest` 返回优先 H.264 的播放与 poster 地址；`GET /api/v1/tasks/:id/video/frame-timetable?from=0&to=120` 返回 `ffprobe` 真实 `pts_ms`（无时间表返回 `source: "estimated"`）。
- **几何类型**：
  - 矩形框：逐帧 `video_bbox`、轨迹 `video_track_bbox`（仅存 `keyframes[]`，插值前端计算；旧关键帧缺 `source` 显示未知，不回退标注级 `source`）。
  - 像素 Mask：图片 `raster_mask`、视频单帧 `video_mask`、视频轨迹 `video_track_mask`（帧间按最近关键帧保持）。
- **内容寻址 RLE 引用**：
  - 上传：`POST /api/v1/tasks/{task_id}/mask-content` 提交 `{encoding:"coco_rle", size, counts}`（可选 `storage_encoding:"gzip"` 与请求头 `Content-Encoding: gzip`），返回 `coco_rle_ref` 引用（含 `object_key / sha256 / runs / bytes`）。每 task 未认领匿名上传上限 256（超限 `422 mask_quota_exceeded`，24h 清理）。
  - 读取：`GET /api/v1/annotations/{annotation_id}/mask-content[/{frame_index}]` 返回 `Cache-Control: private, no-cache` + ETag/304；归属缺失返 `409 raster_object_storage_unpinned`，内容锁冲突返 `409 mask_content_busy`。图片候选读取见[图片原生候选内容](./predictions.md#图片原生候选内容)。

## Mask / Polygon 原子操作与几何转换

### Mask 实例原子操作（`mask-mutations:commit`）

`POST /api/v1/tasks/:id/annotations/mask-mutations:commit` 在单事务内原子提交，字段含 `idempotency_key`、`operation`（`slice_mask / split_components / copy_component / copy_keyframe / join_masks / overlap`）、`scope`、`scope_fingerprint`、`expected_versions`（缺项 `428 expected_versions_missing`）、`mutations`（`update|create|delete`）与受控 `report`（服务端重算指标）。

- **硬预算**：请求体 ≤12 MiB，范围候选 / 版本 / mutation / RLE 引用各 ≤1,000，单次验证 runs ≤200 万，派生 RLE ≤100 万 runs，代数与连通域扫描 ≤500 万步，严格非重叠 bbox 剪枝后 ≤10 万对。
- **像素代数核验**：服务端逐像素复算连通域、并集、非重叠与差集；视频 `join_masks` 仅在当前帧建副本不删源轨，视频 `update` 仅重验当前帧新引用。
- **Mask 直线切割**（`operation: "slice_mask"`，仅图片）：提交 2 归一化不同端点 `cut_path`，按像素中心叉积 `>=0` 归左侧（无 epsilon），1 update（较大或等大左侧）+ 1 create（来源须未锁且无活动子对象）。响应附 `slice_restore`，复用下文 `slices/{operation_id}:restore`（保护 revision 30 天，超期 `410 restore_expired`）。

### Polygon 原子切割与恢复

- `POST /api/v1/tasks/{task_id}/annotations/polygon-slices:commit`：提交 `annotation_id`、`expected_version`、`idempotency_key`、`cut_path`（2–256 非自交归一化点，恰好穿越简单单外环 Polygon 两次；面积容差 `max(1e-10, source_area * 1e-8)`，交点 / 自交预算各 100 万步；大区域保留原 ID）。
- `POST /api/v1/tasks/{task_id}/annotations/slices/{operation_id}:restore`：提交 `target: before|after`、`expected_versions`（完整含 inactive）、`idempotency_key`（30 天内有效，撤销 / 重做须换新 key）。两接口在 SDK 明确列为 excluded。详见 [ADR-0074](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0074-atomic-annotation-slice-restore.md)。

### 标注转换计划

`POST /api/v1/tasks/:id/annotation-conversions:dry-run`（≤100 同类型标注，原尺寸 × 对象 / 关键帧数 ≤32 Mi 像素，超限 `422 conversion_budget_exceeded`；签发 10 分钟 `plan_token`，不写对象存储）→ `POST /api/v1/tasks/:id/annotation-conversions:execute`（传 `plan_token`、幂等 key、replace / lossy 确认，按 `task → lock → segment → mask ref → reservation → annotation UUID` 加锁重算并原子落库）。支持图片 polygon↔mask、mask→紧致 bbox；视频 polygon→`video_track_mask`、mask track 当前帧→`video_bbox`。

## 原生 AI Mask 候选采纳

`POST /api/v1/tasks/:id/ai-mask-candidates/accept` 将交互式推理返回的短生命周期原生 Mask 原子入库（切勿拆为上传 + 创建两步）：
- 提交 `idempotency_key`、候选 RLE、`candidate_id`、`prompt_revision`、平台 `receipt`（须含 `original_input` 原件来源证据；精修 `target.mode=refine` 另传 `source_annotation_id`、`source_version` 与 `If-Match`）。
- 托管需 `annotations:write`（精修读原 Mask 另需 `annotations:read`）；原地引用另需 `tasks:read` 并重验严格原图。原子写 Prediction / lineage / decision / Annotation / 审计，同 key 同参回放完整响应。

## 视频轨迹转换、组合与 3D 轨迹操作

- **轨迹转独立框**：`POST /api/v1/tasks/:id/annotations/:annotation_id/video/convert-to-bboxes`（`operation: copy|split`、`scope: frame|track`、`frame_index?`、`frame_mode: keyframes|all_frames`）。
- **轨迹组合**：`POST /api/v1/tasks/:id/annotations/video/track-compositions` 支持 `aggregate_bboxes`、`split_track`、`merge_tracks`（自动补 `outside` gap）、`join_tracks`（`gap_mode: interpolate|outside`），返回 `{updated_annotations, created_annotations, deleted_annotation_ids}`。
- **3D 轨迹拆分与合并**（仅改 `track_id` 与版本，单次 ≤5,000 成员，超限 `422 track_member_limit_exceeded`）：
  `GET /tasks/:id/track-operations/candidates?track_id=...` → `POST /tasks/:id/track-operations/preview`（返回 `snapshot_token`）→ `POST /tasks/:id/track-operations`（`split` 按 `split_after_frame`，`merge` 要求同类且活跃帧不重叠；快照过期 `409 track_snapshot_stale`）。

### 跨帧延续、插值与批量传播

`POST /api/v1/tasks/{task_id}/annotations/{annotation_id}/propagate`、`.../annotations/propagate-batch`、`.../annotations/interpolate-range` 以及异步传播作业 `POST /api/v1/tasks/{task_id}/cross-frame-jobs`（3D 点云为 `point_cloud_cross_frame`，2D 图像场景为 `scene_cross_frame`）均支持多模态传感器作用域参数：

- `sensor_scope`：`primary`（默认，仅主传感器 3D `box_3d` 或图像场景主图）、`camera`（仅指定 `sensor_role` 的相机 2D 标注）或 `all`（同时处理 3D 与已固化的相机 2D 标注；`sensor_scope="primary"` 时禁止传 `sensor_role`）。
- `conflict_policy`（仅 `cross-frame-jobs`）：
  - `skip_existing`（默认）跳过已有同轨迹标注。
  - `overwrite_derived` 仅覆盖未锁定的派生标注，保护关键帧与导入样本。
  - `overwrite` 覆盖所有未锁定的同轨迹标注（含人工关键帧和导入样本），覆盖后转为 `derived`。

`POST /api/v1/tasks/{task_id}/cross-frame-jobs/{job_id}/retry-failed` 沿用原任务的 `conflict_policy`、`sensor_scope` 与 `sensor_role`。区间插值始终跳过已有帧，支持 `box_3d`、`bbox`、`rotated_bbox` 与 `keypoint`（多边形返 `422`）。

## 候选预测、历史与图片金字塔

- **候选预测**：`GET /api/v1/tasks/:id/predictions`（需 `annotations:read`）返回经 `to_internal_shape` 转换的内部 schema（见[Schema 适配器陷阱](../../dev/troubleshooting/schema-adapter-pitfalls)）。
- **驳回预测**：`POST /api/v1/tasks/:id/predictions/reject` 按 `(prediction_id, shape_index)` 过滤隐藏。

### 采纳预测

`POST /api/v1/tasks/:id/annotations/accept`（`{prediction_id, shape_index}`）写入 `source=ai-accepted`、映射类别 alias 并记 `annotation.prediction_accepted` 审计；托管视频整段预标另核验保存候选、当前原件与掩码内容（见[托管视频固定输入](./predictions.md#托管视频的固定输入)）。

### 历史、导出预检与图片金字塔

- **历史、格式目录与导出预检**：`GET /tasks/:id/{history,comments}` 与 `GET /annotations/{annotation_id}/history` 均按实际任务权限鉴权；项目格式目录 `GET /projects/{project_id}/formats` 按项目模态返回统一 `FormatDescriptor`（支持 `direction=import|export` 与 `target=annotations|predictions` 筛选，拒绝 `direction=export` 混用 `target`）；Mask 格式导出预检 `POST /projects/{project_id}/mask-formats/exports:preflight` 需 `export.annotations`；点云质量派发失败 `503` 保留 `run_id` 与 `async_job_id`。
- **图片金字塔与点云分块 LOD**：`GET /tasks/{id}/image-pyramid`、`POST .../asset-urls`（批签 ≤128 项去重）与 `POST .../retry` 沿用 `annotations:read` 与当前 Task 可见性；原件须已登记 `DatasetAsset` 或 `TaskOriginal`（拒原地引用），每次尝试固定独立输出位置并在签名前完整核验 manifest / tile，旧无归属 ready 代须显式重试（详见[派生资产合同](../../dev/concepts/image-pyramid-assets)）。`GET /tasks/{id}/point-cloud/manifest` 对 `.bin` 点云返回可选 `bin_layout`；当服务端配置只读挂载 `POINT_CLOUD_LOD_DIR` 且已发布对应原件的不可变八叉树包时，额外返回 `point_cloud_lod_url`，由 `GET /tasks/{id}/point-cloud/lod` 与 `/lod/chunks/{chunk_sha256}`（需 `tasks:read` 与原件身份核验）按 HTTP Range 流式下发 `aap-pointcloud-lod/v1` 节点块。

## 相关

- [预测与预标注](./predictions) · [WebSocket 协作](../../dev/reference/ws-protocol)
- SDK 工作流：[任务上下文与几何工作流](/sdk/task-workflows) · [讨论与质量处理](/sdk/annotation-quality)
