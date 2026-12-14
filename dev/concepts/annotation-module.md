---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-14
---

# 标注模块

本页说明 `Annotation` / `AnnotationDraft` 的数据模型、写入与并发边界、光栅掩码与 3D 跨帧能力，以及标注变更如何回推 Task / Batch 状态。

## 模块定位与代码入口

`Annotation` 是用户最终提交的结构化标注；只有改变有效标注数并引起 Task `pending ↔ in_progress` 翻转的写入，才会触发 Batch 自动迁移。经典 `Prediction` 须经用户采纳才建 `Annotation`（`parent_prediction_id` 为业务软引用）；原生交互 Mask 接受在同一事务内同时写溯源与 `Annotation`。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/annotation-module-map.svg"
  alt="Annotation 模块关系图，展示当前手工写入主链、经典预测采纳、原生交互 Mask 接受、条件性的 task 与 batch 回写，以及当前未接入路由的 AnnotationDraft"
  caption="Annotation 模块全景：实线为当前主链，灰色虚线表示未接入的后端草稿模型"
/>

| 位置 | 职责 |
| :--- | :--- |
| `apps/api/app/db/models/annotation.py` / `annotation_operation.py` / `annotation_conversion_plan.py` | `Annotation`、创建收据/原子操作/lineage 账本与短期转换计划模型 |
| `apps/api/app/db/models/task_lock.py` | `AnnotationDraft` 模型（仅存 model/service，**未接入 HTTP 路由或主链**） |
| `apps/api/app/services/annotation.py`、`mask_mutation.py`、`annotation_slice.py`、`mask_slice_restore.py`、`annotation_conversion.py` | CRUD、预测采纳、Mask 原子变更、Polygon/Mask 切割与 30 天受限恢复、转换计划 |
| `apps/api/app/application/annotation_create.py`、`mask_annotation_slices.py`、`annotation_cross_frame.py`、`candidate_decision.py` | 原请求事务内的创建收据、切割/恢复、跨帧与候选决策端口实现 |
| `apps/api/app/api/v1/tasks/{annotations,predictions,mask_mutations}.py` | HTTP 入口 |
| `apps/web/src/api/tasks.ts`、`hooks/{useTasks,usePredictions}.ts`、`pages/Workbench/stages/{image,video}/use*AnnotationActions.ts`、`state/useWorkbenchOfflineQueue.ts` | 前端 API、乐观更新、动作消费与 IndexedDB 原子离线队列 |

## 数据模型与几何契约

### `Annotation` 核心字段

| 字段 | 含义 |
| :--- | :--- |
| `task_id` / `project_id` / `user_id` | 所属任务、项目与创建者 |
| `source` | `manual` / `prediction_based` / `interpolated` |
| `annotation_type` / `tool_unit_id` | 几何类型与工具单位（见下方） |
| `class_name` / `geometry` / `confidence` | 类别名、JSONB 几何体与置信度 |
| `parent_prediction_id` / `parent_annotation_id` | AI 来源软引用；单层父子框归属（须同 task、父框顶层且活跃；删除父框级联软删子框；前端 Alt 拖父框联动平移子框） |
| `track_id` / `scene_track_id` / `temporal_role` | 跨帧链键 `trk_<uuid.hex>`；Scene Track 外键（`scene_tracks.owner_sensor_role` 区分主传感器与 `camera_*` 独立 2D 轨迹）；时间角色 `keyframe`/`derived`/`sample` |
| `sensor_role` / `sensor_dataset_item_id` / `sensor_visibility` / `calibration_{revision,digest}` | 多模态相机 2D 上下文（前三项同空或同非空；标定修订与摘要在已标定相机成对非空、未标定相机成对为空；支持 6 类 2D 矢量几何与四列唯一索引 `(task_id, scene_track_id, sensor_role, annotation_type)`，见 [ADR-0215](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0215-multimodal-2d-camera-annotation-model.md)） |
| `attributes` / `attributes_meta` | JSONB 属性与最小 sidecar 溯源（仅记 `origin=ai` 键及 `model_ref`；人工改值或删键时由 `_sync_attributes_meta` 清除，防残留） |
| `is_active` / `was_cancelled` / `version` | 软删除标志（有效标注须 `is_active=True AND was_cancelled=False`）与乐观锁版本号 |

### Geometry Union（`schemas/_jsonb_types.py`）

| `geometry.type` | 用途与持久化语义 |
| :--- | :--- |
| `bbox` / `rotated_bbox` | 归一化矩形框 / 旋转框（`{cx,cy,w,h,angle}`，`angle ∈ [0,360)` 顺时针） |
| `polygon` / `multi_polygon` / `polyline` | 带 `holes` 单环 / 多连通域（mask 派生）/ 开放折线（≥2 点） |
| `keypoint` | `{x,y,v}`（`v ∈ {0,1,2}`），骨骼拓扑存于 `project.tool_bindings["keypoint"].keypoint_schema` |
| `raster_mask` / `video_mask` / `video_track_mask` | 内容寻址 `coco_rle_ref`（单图 / 视频单帧 / 视频关键帧轨迹） |
| `video_bbox` / `video_track_bbox` / `video_track_{polygon,polyline}` | 视频单帧框或 compact 轨迹（仅存 `keyframes[]` 与 `outside`/`occluded`，不把插值帧写库） |

- **属性派生渲染（`style_occluded`）**：`Annotation.is_occluded` 列已在迁移 `0088` 移除；图片遮挡改由项目 `attribute_schema`（`text`/`number`/`boolean`/`select`/`multiselect`/`range`）的 `boolean` 字段开启 `style_occluded` 派生虚线半透渲染。
- **选中框二次推理（`POST /tasks/{id}/annotations/{aid}/secondary-inference`）**：同步在单框 ROI 上执行分类/OCR（回写属性并标 `origin=ai`，同步递增 `version`）或子物检测（回映原图坐标建子框，未知类回落 `__unknown`），复用 `prediction_context` 与 `prediction_roi`，经 `SecondaryInferenceWritePort` 在最终锁内复核源对象版本后落库（超时转 `504`，连接错误转 `502`，裁剪退化 `422`；前端参数按 `backendId:modelId` 持久化于 `User.preferences.ai.secondary_by_model`）。

## 光栅掩码（`raster_mask`）、原子变更与质检修复

- **存储与能力门控**：`GET /tasks/{id}/mask-capabilities` 下发有效能力；原生写入须同时通过部署总闸、项目 opt-in、`region` 绑定与锁。`polygon | multi_polygon | raster_mask` 仅可在同 `region` 单元原位转换并携带 `If-Match`；读取复核 SHA-256 与 canonical bytes，GC 仅回收无 active annotation / prediction / staged tracker / 有效 decision / 回滚期内 before-ref 引用且过宽限期的对象。
- **浏览器缓存、Worker 池与大画布**：
  - 显示缓存按 `navigator.deviceMemory` 分为 `64 / 128 / 192 MiB`（默认 `128 MiB`，并发下载 `1/2/4`），单对象超预算保留 ≤1 MP 预览并用 RLE 精确命中查询。
  - `RasterMaskWorkerPool`（Low 档 1 slot，其余 2 slot；队列 ≤32；超时分析 `15s` / 操作 `30s` / tile merge `60s`）；`512²` tile 1-bit XOR 撤销历史最多 `100` 条（预算 `16 / 32 / 64 MiB`）。
  - 图片 RLE 上限 `8192` 单边 / `67,108,864` 总像素（视频与交互 AI 为 `4096` / `16,777,216`）；超 `4096` 单边或 dense 预算自动切 `SparseMaskTileStore`，仅开放局部编辑与视口 morphology，整图扫描类操作拒返 `large_mask_full_scan_required`。
  - **WebGPU 候选加速**：仅 slot 0 用于 `≥2048²` 大 ROI `square dilate`，首次失败进入 `30s` cooldown，连续第二次失败当前页固定回退 CPU；最近 `20` 次脱敏 compute event 可附 BUG 报告（排障见[栅格 Mask WebGPU 与大画布排障](../troubleshooting/raster-mask-webgpu)）。
- **原子多对象操作（`POST /tasks/{id}/annotations/mask-mutations:commit`）**：split / copy / keyframe copy / join / overlap 冻结 `expected_versions` 并复核对象存储实际 RLE 代数后单事务写标注、`annotation_operations`（按 task + actor + idempotency key 去重）与 `annotation_lineage_edges`（软引用）。
- **标注转换计划与交互 Mask 原子接受**：转换走 `dry-run`（10 分钟有效 token，不写存储）→ `execute`；交互 AI 原生 Mask 通过短生命周期 receipt 经 `POST /tasks/{id}/ai-mask-candidates/accept` 单事务写 `source=interactive_accept` 溯源 Prediction、decision 与 Annotation（旧预测采纳接口拒绝该溯源记录）。
- **Mask 质检修复（`dry-run` 15 分钟冻结 → `execute` → `resume` / `rollback`）**：确定性分片（task + 100 mutation）复用 `MaskMutationService`；SAM/Tracker 仅生成候选不越过审阅；回滚按分片逆序校验全部 after version 后恢复 before geometry；Mask QC issue 决策由 `services/mask_qc/service.py::decide_issue` 拒绝过期问题。

## 写入路径、幂等收据与并发控制

- **手工创建（`POST /tasks/{id}/annotations`）**：经 `AnnotationCreatePort` / `application/annotation_create.py`；可选 `Idempotency-Key`（trim 后 1–128 字符）按 `actor + task + key` 与 canonical JSON 摘要重放冻结 `AnnotationOut`（同键异摘要返 `409` 及原 `operation_id`）。首次创建顺序：写标注与任务统计 → `TaskLockService.heartbeat()` → 冻结收据 → `annotation.create` 审计 → commit。
- **更新、轨迹关联与乐观锁（`PATCH` / `POST .../link-track`）**：`PATCH` 修改 `geometry`/`class_name`/`confidence`/`attributes`/`is_locked`/`is_hidden`/`sensor_visibility`（及 `confirm_calibration`），递增 `version` 并回传 `ETag: W/"{version}"`；携带 `If-Match` 冲突返 `409 version_mismatch`（`task lock` 管「谁能编辑」，`version` 管「防旧数据覆盖」）。`POST /tasks/{id}/annotations/{aid}/link-track` 基于 `expected_version` 与 `expected_track_revision` CAS 将独立相机 2D 标注关联或解绑至 3D `SceneTrack`（无需跨表搬迁）。
- **删除（`DELETE`）**：软删 `is_active = False`（父框级联子框）→ 重算任务统计 → 锁续期 → `ANNOTATION_DELETE` 审计。
- **视频轨迹转独立框（`POST .../video/convert-to-bboxes`）**：支持 `copy`/`split`、`frame`/`track`（`keyframes`/`all_frames`，`outside` 阻断插值），单次上限 `5000` 框。
- **Polygon/Mask 切割与 30 天受限恢复**：由 `annotation_slice_contracts` 与 `application/mask_annotation_slices.py` 编排，账本仅存版本与摘要引用（不复制 RLE 正文）。

<span id="跨帧-propagate-与插值3d-时序" aria-hidden="true"></span>

## 跨帧 propagate 与插值（3D 时序）

核心纯几何位于 `apps/api/app/services/ego_transform.py`（`compensate_psr`、`interpolate_psr`，euler 约定与 Three.js 锁步），经 `AnnotationCrossFramePort` / `application/annotation_cross_frame.py` 执行：

- **身份对齐**：3D 标注同时关联 `track_id` 与 `scene_track_id`（见[Scene Track 与轨迹生命周期](./scene-track-lifecycle)）；紧凑视频轨迹由 `prepare_compact_track_identity()` 将列 `track_id` 与 `geometry.track_id` 镜像对齐（`PATCH` 禁止改 `track_id`；迁移 `0118` 建偏索引 `ix_annotations_project_track_active`）。
- **单条 / 批量延续**：`POST .../propagate`（或 `.../propagate-to-task`）与 `.../propagate-batch`（单事务全成功/全回滚，支持 `sensor_scope: "primary" | "camera" | "all"` 与 `sensor_role`）；3D `box_3d` 在源与目标均有 ego pose 时用 `compensate_psr` 做运动补偿，缺 pose 退化为原样复制，响应带 `motion_compensated`。
- **区间插值（`POST .../interpolate-range`）**：同样支持 `sensor_scope` 与 `sensor_role`；3D 按 `track_id` 两端关键帧在世界系线性内插中心/尺寸 + slerp 朝向（缺 pose 走 ego 系），2D 支持 `bbox` 线性、`rotated_bbox` 最短弧角与 `keypoint` 两端可见槽线性（多边形返 `422`），产物标 `source="interpolated"`、`temporal_role="derived"`，幂等跳过已有同 `track_id` 帧。`point_mask_3d`、`polyline` 与 `raster_mask` 不支持跨帧。

## 预测采纳

- **预测采纳（`CandidateDecisionPort.accept/reject`）**：强制绑定 `LabelingWriteScope` 并校验 Prediction 归属当前 URL `task_id`（跨题 404）；`shape_index=i` 写入 `attributes._shape_index` 实现 `(predictionId, shapeIndex)` 独立采纳；按 `prediction.tool_unit_id` 从 `project.tool_bindings` 将英文 alias 映回项目类别名；驳回在 Task 锁内刷新 `rejected_shape_indexes` 后合并防并发覆盖。

## 工具单位（tool_unit）维度

`tool_unit_id` 必填（`bbox` / `polyline` / `region` / `lidar_box_3d` / `rotated_bbox` / `keypoint` / `point_mask_3d`），写入按 `project.tool_bindings[unit].classes` 软校验（空集放行，不命中 422）；同名类跨 unit 强隔离（[ADR-0026](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0026-tool-unit-class-and-attribute-binding.md)）。已退役的 `ai_interactive` 在写入 schema 按几何自动重映并告警。

## Task / Batch 回写、审计与历史鉴权

- **`_update_task_stats()`**：重算有效标注数（纳入主传感器标注、单帧独立相机 2D 标注及归属相机独立 2D 轨迹的标注，不重复计入挂靠在 3D `SceneTrack` 下的附属相机 2D 成员）、`is_labeled`，并在首次写入（`count > 0`：`pending → in_progress`）或删空（`count == 0`：`in_progress → pending`）时触发 `BatchService.check_auto_transitions()` 与 `recalculate_counters()`。
- **审计与历史**：写入伴随 `TaskLockService.heartbeat()` 与 `ANNOTATION_{CREATE,UPDATE,DELETE,ATTRIBUTE_CHANGE}`（审核态编辑记 `TASK_REVIEWER_EDIT`）。`GET /annotations/{id}/history` 与 `/tasks/{id}/history` 均依据底层任务当前项目/批次/分派可见性鉴权（含软删标注）。
- **常见澄清**：`AnnotationDraft` 尚未接入主链；前端 `sessionStorage["canvas_draft:*"]`（5 分钟 TTL）仅存讨论区评论涂鸦；图片「遮挡」通过 `style_occluded` 属性开关实现而非表列。

## 相关文档

- [任务模块](./task-module) · [审核模块](./review-module) · [Task Lock](./task-locking) · [AI 预标注接管](./ai-preannotate-handoff)
