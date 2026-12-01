---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-19
---

# 批次模块

`TaskBatch` 将项目任务分组，承载单标注员/单审核员分派、批次状态机、派题边界、`admin_locked` 冻结锁与审核/重置联动（决策参考 [ADR-0008](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0008-batch-admin-locked-status.md)）。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/batch-module-map.svg"
  alt="Batch 模块关系图，展示管理 API、任务事件、批量预标 worker、BatchService、TaskBatch、scheduler 与项目计数和 WebSocket 的关系"
  caption="Batch 模块全景：区分管理调用、派题查询、task 状态回写与异步 worker 旁路"
/>

## 代码入口与数据模型

| 位置 | 作用 |
| :--- | :--- |
| `db/models/task_batch.py`、`db/enums.py`、`schemas/batch.py` | `TaskBatch` 模型、`BatchStatus` 枚举与 schema |
| `services/batch.py`、`services/batch_permissions.py`、`api/v1/batches.py`、`api/v1/admin_preannotate.py` | 状态机、切分、批量操作、重置、清理与权限 |
| `services/scheduler.py`、`services/annotation.py`、`api/v1/tasks/{lifecycle,review}.py` | 派题过滤与任务/标注事件回写 |
| `apps/web/src/api/batches.ts`、`pages/Projects/sections/Batches{Section,KanbanView}.tsx`、`components/badges/BatchStatusBadge.tsx` | 前端 API、列表/看板镜像与徽章 |

核心字段：`project_id`、`dataset_id`、`display_id`、`status`、`priority`、`annotator_id` / `reviewer_id`（单值真值；`assigned_user_ids` 仅为兼容派生）、`review_feedback`、`reviewed_{at,by}`、`admin_locked`/`admin_lock_*`、`{total,completed,review,approved,rejected}_tasks`。

## 状态机

合法状态：`draft`、`active`、`pre_annotated`、`annotating`、`reviewing`、`approved`、`rejected`、`archived`（后端真值 `BatchService.VALID_TRANSITIONS`；`reset_to_draft` 为状态机外 owner 旁路）。

<ExcalidrawDiagram
  src="/diagrams/shared/state-machines/batch-lifecycle.svg"
  alt="Batch 的全部正常合法迁移，包括 AI 预标、标注、审核、归档和 owner 逆向恢复路径"
  caption="Batch 正常状态迁移（对应 BatchService.VALID_TRANSITIONS）"
/>

- **自动迁移**：
  - `active → pre_annotated`：批量预标完成且非全失败（worker 推进）；
  - `active | pre_annotated → annotating`：批次内出现 `in_progress` 或 `rejected` 任务（由 `AnnotationService._update_task_stats()` 触发）；
  - `annotating → reviewing`：批次内无剩余 `pending`/`in_progress`/`rejected` 任务。
  - `reviewing → annotating` 不会自动反推；任务 `withdraw`/`reopen`/`accept-rejection` 通过路由调用 `check_auto_transitions()` 与 `recalculate_counters()`。
- **手工迁移权限（`assert_can_transition`）**：owner/`super_admin` 兜底；`annotator` 仅送审本人 `annotating → reviewing`；`reviewer` 负责 `reviewing → approved/rejected`。反向迁移（`archived → active`、`approved/rejected → reviewing`、`pre_annotated → active`）限 owner 且强制填 `reason`。
- **调度联动**：`/tasks/next` 仅选 `active`/`annotating`、未 `admin_locked` 且命中可见性的批次并按 `priority` 排序；未分批（`batch_id=None`）任务对普通标注员不可见。

## 核心批次操作

- **切分策略（`split`）**：`metadata`（键值过滤）、`id_range`（显式 ID）、`random`（分 `n_batches` 批；`split-random` 拒超可用任务数返 `400`）、`by_scene`（按 `scene_id` 分组并写 `sequence_order = frame_index`）。`project.scene_mode=True` 时强制 `strategy="by_scene"`，否则返 `422`。
- **删除保护（`DELETE /batches/{id}?force=false` / `bulk-delete`）**：`_count_protected_tasks` 统计 `non_pending`、`predicted` 与去重并集 `affected`；`force=False` 且 `affected > 0` 返 `409 batch_has_active_work`（`requires_force: true`）；`force=True` 先执行 `_reset_and_clean_batch_tasks` 再解绑删除（审计记 `project_id`/`affected_tasks`/`forced`）。
- **`_reset_and_clean_batch_tasks`**：非 `pending` 任务回 `pending`、删 `TaskLock`、清该批 `batch_predict` `AsyncJob` 并调 `clean_task_predictions`。

### `clean_task_predictions`

由 `_reset_and_clean_batch_tasks` 与 `batch_predict(overwrite)` 共用（调用方事务内不自行提交）：经 `annotation_cleanup` 软删 `source="prediction_based"` 标注（保留人工标注）并置空残留 `parent_prediction_id` → 经 `PredictionService.delete_for_tasks()` 删 `prediction_metas`/`predictions`/`failed_predictions` → `total_predictions` 归零并重算 `total_annotations`/`is_labeled`（无主体系统清理将受影响任务贡献证据保守置未知）。

- **`reject_batch` vs `reset_to_draft`**：前者仅将 `review`/`completed` 回 `pending`、保留标注历史并写 `review_feedback`；后者任意态回 `draft`、清审核元数据并执行 `_reset_and_clean_batch_tasks`。
- **批量操作与导出**：支持 `bulk-{archive,delete,reassign,activate,approve,reject}`、`admin-{lock,unlock}`；批次导出（`POST /projects/{id}/batches/{bid}/export`）强制 `export.annotations`，视频轨迹文件名用 `*_video_tracks.json`；批次审计 `/batches/{bid}/audit-logs` 校验归属并支持已删批次按 `detail_json.project_id` 追溯。

## 同步与测试锚点

改状态或 `VALID_TRANSITIONS` 时同步更新前端 `BatchesKanbanView.tsx`、`BatchStatusBadge.tsx`、OpenAPI 与[用户指南 · 批次](/user-guide/projects/batch)。核心测试：`test_batch_lifecycle.py`、`test_project_attribute_schema_and_batch_reset.py`、`test_batch_pre_annotated.py`、`Batches{Section,KanbanView}.test.tsx`。
