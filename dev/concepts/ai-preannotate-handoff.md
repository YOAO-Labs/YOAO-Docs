---
title: AI 预标注接管
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-17
---

# AI 预标注接管

本页说明批量预标注的 `pre_annotated` 语义、人工接管断点、候选采纳契约及 `/ai-pre` 清理回滚路径。流水线执行细节见[预标注流水线](./prediction-pipeline)。

## 全链路总图与接管断点

<ExcalidrawDiagram
  src="/diagrams/shared/ai/ai-preannotation-handoff.svg"
  alt="AI 预标注从 owner 触发、API 提交 AsyncJob、Celery 派发、worker 认领、服务池推理到人工接管的完整流程"
  caption="AI 预标注与人工接管：持久受理、同一作业执行与当前接管断点"
/>

- **先提交再派发**：`POST /projects/{id}/preannotate` 先提交 `AsyncJob(kind=batch_predict)` 并以该 UUID 作为 Celery task ID 入队；派发异常仅将仍为 `pending` 的行原子置 `failed`。
- **现存接管断点**：普通 assigned annotator 的任务列表与 `/tasks/next` 排除 `pre_annotated` 批次；现阶段须由 owner / `super_admin` 从 `/ai-pre` 深链进入工作台产生首个有效 `Annotation` 使批次推进至 `annotating` 后，普通标注员才恢复常规可见性。
- **模态分流与路由**：全局 `/ai-pre/{pipelines,jobs,failures}` 与项目 `/projects/:id/preannotate/{run,pipeline,jobs,failures}` 统一承载四子页架构（`/ai-pre?project=` 自动切入项目子路由）；图像项目走批量/多阶段链路，视频项目支持整段序列与逐帧检测（交互追踪由工作台发起），3D 点云项目不执行批量预标但支持外部预测导入、就绪批次审阅与按来源清理。

## 代码入口与管理权限范围

| 位置 | 作用 |
| :--- | :--- |
| `api/v1/projects.py`、`api/v1/admin_preannotate.py` | 触发预标、`/admin/preannotate-{queue,summary}` 与 `bulk-clear` |
| `application/preannotation_execution.py`、`bulk_clear_preannotate.py`、`workers/tasks.py` | 批量执行编排、批量清理与 Celery 入口 |
| `services/prediction.py`、`services/batch.py`、`db/models/{prediction,async_job}.py` | 候选/失败/作业写入与批次状态迁移 |
| `apps/web/src/pages/AIPreAnnotate/`、`hooks/{usePredictions,useBatchEventsSocket}.ts`、`utils/batchPreannotation.ts` | 前端编排/队列/历史页与缓存同步 |

- **管理面范围门禁**：`GET /admin/preannotate-{queue,summary}` 对 `project_admin` 严格限定其负责项目（`super_admin` 可全局总览）；`POST /projects/{id}/ml-backends/{bid}/warmup` 校验目标 backend 已在项目启用（否则 `404`）。

## 触发准入、产物与 `pre_annotated` 推进

- **触发参数**：`ml_backend_id`（支持自训发布路由，见[在线学习与训练体系](./training-datasets#模型回流与托管注册表)）、`task_ids`、`batch_id`、`prompt`、`output_mode`、`params`、`pipeline_stages`（多阶段编排，见[多阶段预标注](./prediction-pipeline#多阶段预标注pipeline_stages路径-b)）。
- **批次准入（`allows_bulk_preannotation`）**：仅允许 `active` 或**未分派人员**（`annotator_id` 与 `reviewer_id` 均为空）的 `draft` 批次（已分派 `draft`、`pre_annotated`、`annotating` 拒绝批量预标；工作台单题 `execution_scope=workbench` 走独立口径）。改派时 `BatchService` 广播 `batch.assignment_changed`，前端 `useBatchEventsSocket` 实时刷新可预标资格。
- **Worker 产物与原件校验**：Worker 通过 `prediction_originals` / `video_prediction_originals` 严格核验原件并使用 `PredictionInputLease` 隔离临时输入（见[预测临时输入回收](./original-access-and-retention#导入暂存与预测临时输入回收-迁移-0212、0238–0241、0250)）。成功写 `Prediction`、`PredictionMeta`（含 `extra.pipeline`）与 `task.total_predictions`；单题失败写 `FailedPrediction`（GPU 仲裁拒绝记 `extra.gpu_arbiter_error`）；终态写 `AsyncJob.result`（含 `pipeline_stages` 与 `gpu_arbiter_failures`）。
- **`active → pre_annotated` 条件**：指定 `batch_id` + 至少一题可处理且非全失败 + 当前为 `active` + 常规 task 批处理收尾（未分派 `draft` 保持 `draft`；`execution_unit=frame` 不推进 batch）。

## 人工接管与采纳契约

- 首次接管方式：采纳候选、采纳后修改、忽略候选手工标注，或使用 **Magic Box**（SAM bbox prompt → 自动取外接框直接落 `bbox`）。
- **分步采纳与属性覆盖**：工作台选中未采纳候选时只读预览属性；分步采纳模式下从候选列表行触发采纳会自动附带审阅区草稿作为 `attribute_overrides`（画布贴框采纳仍按原值）。
- **采纳 API 契约（`POST /api/v1/tasks/{task_id}/predictions/{prediction_id}/accept`）**：
  - `attribute_overrides: dict | None` 仅覆盖业务属性键（不影响 `_shape_index`）；select 值不在 options 时软告警不阻断。
  - 响应**仅返回本次新建的 `list[AnnotationOut]`**；prediction 不存在或 `shape_index` 越界返 `404`。
  - 首个有效标注触发 `task: pending → in_progress` 与 `batch: pre_annotated → annotating`。

## 批量清理与回滚（`POST /admin/preannotate-queue/bulk-clear`）

由 `application/bulk_clear_preannotate.py` 编排（保留输入顺序、单次事务提交，需平台管理员或项目负责人权限）：

| 模式 | 清理范围与状态变化 |
| :--- | :--- |
| `predictions_only` | 删除 `prediction_metas` / `predictions` / `failed_predictions` / 对应 `batch_predict` `async_jobs`；解绑标注 `parent_prediction_id`（保留人工与已采纳 AI 标注、任务进度与证据）；`pre_annotated → active`（不删存储字节） |
| `reset_to_draft` | 复用 `BatchService.reset_to_draft()`：删上述预测产物、清任务锁与审核元数据、所有非 `pending` 任务回 `pending`、软删 `source="prediction_based"` 标注（保留人工标注）、清当前审核证据并清空已失效成员继承分派 |

## 相关文档

- [预标注流水线](./prediction-pipeline) · [在线学习与训练体系](./training-datasets) · [批次模块](./batch-module) · [标注模块](./annotation-module) · [批次生命周期（端到端）](./batch-lifecycle-end-to-end)
