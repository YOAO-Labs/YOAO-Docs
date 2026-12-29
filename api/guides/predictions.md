---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# Predictions / Async Jobs

候选预测（`predictions`，`/tasks/:id/predictions`）与后台作业历史（`async_jobs`，`/async-jobs`）分离。Schema 边界：DB 存 Label Studio 兼容格式，API 经 `to_internal_shape` 输出内部 schema（见[API Schema 边界](../../dev/concepts/api-schema-boundary)与[Schema 适配器陷阱](../../dev/troubleshooting/schema-adapter-pitfalls)）。

## 触发预标与固定输入

`POST /api/v1/projects/:id/preannotate` 先落库 `async_jobs` 再投递 Celery，返回 `200` + `job_id`（目标推理服务健康检查过期返 `409 health_stale`）。`execution_scope="workbench"` 单图预标应保存并复用 UUID `Idempotency-Key`（来源变化返 `409`，暂态受理失败返 `503 Retry-After` 保留原作业）。各路径边界见[媒体输入边界](../../dev/concepts/accepted-media-inputs)。

### 托管图片的固定输入

- 单/多阶段请求排队前冻结配置、过滤后 Task 清单与原件来源（上限 **1,000 题**、私有证明 ≤ 1 MiB；显式 `task_ids` ≤ 200）。
- Worker 从保存位置核验 SHA/大小（单图 ≤ **64 MiB**、**3,200 万像素**），每次尝试生成独立临时副本回读后投递（防复用旧 embedding）；整图与 ROI 共用同快照。
- 单条与整 Job 重试沿用原配置与图片来源，缺可信证据的历史失败/待执行作业返 `409 prediction_original_requires_new_request`。

### 托管视频的固定输入

- 整段视频预标（`execution_unit=video`）排队前冻结范围（≤ 1,000 题、证明 ≤ 1 MiB、显式 `task_ids` ≤ 200）；Worker 核验原件并实测探测（单视频 ≤ **5 GiB**、**100 万帧**、探测 ≤ 5 分钟），临时视频上传回读，模型 GET 固定非 null `VersionId`（导入桶须开版本控制）。
- 视频逐帧预标（`execution_unit=frame`）按项目 `video_sampling` 配置为每个准入视频独立冻结 `target_fps`（`mode="fps"`）或固定步长（`mode="step"`）并透传阶段/作业 `prompt`（支持文本提示模型如 SAM 3），兼容 VFR 与 80 字节 IMKH 录像首帧归零重算，完成后发送包含成功/失败/跳过帧数摘要的 `job.completed` 通知。
- 缺证据历史作业返 `409 prediction_video_requires_new_request`。视频轨迹 Mask 读走 `GET /tasks/{tid}/predictions/{pid}/mask-content/{shape_idx}/{frame_idx}` 与 `GET /annotations/{aid}/mask-content/{frame_idx}`（需 `annotations:read`，核验原件与 RLE 归属）。同步视频测试见[托管视频预测测试](./ml-backend.md#托管视频的预测测试)。

### 原地引用图片

- 普通图片项目 `bulk`/`workbench` 预标支持原地引用（API Key 另需 `tasks:read`），排队冻结 Task 清单、版本、Asset/SHA 与模型快照；读源需 worker 持有位置读取锚点（完整缓存见[严格内容读取](verified-content.md#完整原图缓存的接入状态)）。
- 已发布受控实例分割整图源阶段支持引用原生 Mask（逐结果全量核验，frame 与下游原生掩码暂不支持；同步交互见[原地引用同步预测](./ml-backend#原地引用图片的同步预测)）。
- **采纳与撤销恢复**：`POST /tasks/{tid}/predictions/{pid}/accept` 强校验所属任务一致（否则 `404`），保留原数组 `shape_index`（已驳回返 `409`）；支持 `Idempotency-Key`（原生 Mask 用 body `idempotency_key`）。工作台历史恢复走 `POST /api/v1/tasks/{tid}/acceptance-history/{acceptance_key}/restore`（`target: before|after`、完整 `expected_versions`、`idempotency_key`、`video_segment_id`，**30 天**恢复期，需编辑锁/分段租约；有活动 3D 相机成员返冲突）。`mask_repair` 候选采纳走[批量修复独立资格](./tasks-and-annotations.md#mask-质检批量修复)；驳回（`/reject`）不要求原图在线。

## 图片原生候选内容

```http
GET /api/v1/tasks/{task_id}/predictions/{prediction_id}/mask-content/{shape_index}
```

返回 `CocoRleContent`（`encoding:"coco_rle"`, `size`, `counts`），使用查询响应的原始 `shape_index`（每 shape 含自身 `tool_unit_id`）。需任务可见 + `annotations:read`；全局读开关关闭返 `404 raster_mask_read_disabled`，已驳回/替换/交互审计候选返 `404`，非原生 Mask 返 `422`，损坏/尺寸失配返 `409`，存储不可用返 `503 mask_storage_unavailable`。支持 `ETag`/`If-None-Match`（`304` 前重检权限与开关）；读引用已存 RLE 不访问原图。

## 队列快照、导入、清理与重置

| 端点 | 行为与约束 |
| --- | --- |
| `GET /admin/preannotate-queue` & `/preannotate-summary` | 当前 `pre_annotated` 批次快照（`limit` 1–200）与项目状态聚合（项目管理员限自管项目） |
| `POST /admin/preannotate-queue/bulk-clear` | 1–50 个 `batch_ids` + `reason`（10–500 字），无逐项 savepoint 整事务提交。`predictions_only` 仅清预测使 `pre_annotated → active`；`reset_to_draft` 另软删 `prediction_based` 标注、任务回 `pending`、清编辑锁与审核证据并回 `draft` |
| `GET /tasks/:id/predictions` | 按 `model_version`/`min_confidence` 分页查 `ml_backend` / `external_import` 候选 |
| `POST /projects/:id/predictions/purge` | `source_scope`: `external_import` \| `ml_backend` \| `all` + `task_ids?` + `dry_run`（不删已采纳人工标注，写 `predictions.purge` 审计） |
| `POST /admin/batches/:id/reset` | 清该批次预测、失败记录、预标作业索引与锁 |

### 导入外部预测

`POST /api/v1/projects/:project_id/predictions/import?format=native_json&dry_run=false`（完整格式见[外部预测导入](./import)）。Mask 存储/准入错误保留 `409`/`503`（含 `reason`/`message`/`retryable`）并立即回滚整批；普通格式错误单文件返 `422` 回滚，多文件记 `errors[]` 继续。

- **采纳/驳回**：见[任务与标注](./tasks-and-annotations#采纳预测)。
- **WS 通道**：`project:{id}:preannotate`、`global:prediction-jobs`（事件：`progress` / `error` / `done`）。
