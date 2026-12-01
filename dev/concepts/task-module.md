---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-19
---

# 任务模块

`Task` 是最小工作单元（`project_id` 必填，`dataset_item_id` 与 `batch_id` 可空）。React 工作台通过 `GET /tasks` 拉列表并在客户端选题，再分别获取详情、annotations、predictions 与编辑锁（`/tasks/next` 为 scheduler 侧接口，当前前端不消费）。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/task-module-map.svg"
  alt="Task 模块关系图，展示数据模型归属、当前 React 工作台取题和锁流程、未被当前工作台消费的 tasks next 调度旁路，以及 annotation 计数对 task 和 batch 的条件回写"
  caption="Task 模块全景：当前工作台主链与 scheduler side API 分开表示"
/>

## 代码入口

| 位置 | 作用 |
| :--- | :--- |
| `apps/api/app/db/models/task.py`、`db/enums.py`、`schemas/task.py` | `Task` 模型、`TaskStatus` 枚举与响应/锁 schema |
| `apps/api/app/api/v1/tasks/` | list/video/annotations/predictions/lifecycle/review/locks 路由（lifecycle/review 不直写状态） |
| `apps/api/app/application/{task_lifecycle,task_review,task_submission,annotation_mutation,candidate_decision,annotation_cross_frame}.py` | 生命周期/审核/送审（按 200 题分块，锁后投影 `IdentityActorFacts`）、标注修改/候选决策/跨帧编排 |
| `apps/api/app/services/{labeling_tasks,scheduler,task_lock,annotation,labeling_scene}.py` | 状态与项目计数写入、派题与可见性、锁服务、计数回写与邻帧查询 |
| `apps/web/src/api/tasks.ts`、`hooks/useTaskLock.ts`、`pages/Workbench/`、`pages/Review/` | 前端 API、锁生命周期与工作台消费 |

## 核心数据模型

核心字段：`project_id`、`batch_id`、`dataset_item_id`、`display_id`、`file_{name,path,type}`、`status`、`assignee_id`、`reviewer_id`、`assigned_at`、`is_labeled`、`total_annotations`、`total_predictions`、`submitted_at`、`reviewer_claimed_at`、`reviewed_at`、`reject_reason`、`skip_reason`/`skipped_at`、`reopened_count`/`last_reopened_at`、`version`、`sequence_order`（scene 帧序）。数据集关联项目时为现有及后续新增 `dataset_items` 扇出建题并同步 `project.total_tasks`。

## Task 状态机

`TaskStatus` 枚举含 `uploading` / `pending` / `in_progress` / `completed` / `review`；业务运行时审核退回由 `LabelingTaskService.reject_review()` 写入字符串 `"rejected"`（不在枚举中但为实际状态）。

<ExcalidrawDiagram
  src="/diagrams/shared/state-machines/task-lifecycle.svg"
  alt="Task 可由待处理进入编辑，也可从待处理或编辑中送审；审核可撤回、通过或退回，完成和退回后可重新编辑"
  caption="Task 主工作流（运行时代码包含 rejected 状态）"
/>

- `uploading` 仅用于 `/files/upload-init` 直传占位；普通数据集关联任务直接进入 `pending`。
- 首个有效标注触发 `pending → in_progress`，删空最后有效标注回退 `in_progress → pending`（拿题/加锁不改状态）；只有实际翻转且挂在批次下时，`AnnotationService._update_task_stats()` 才调用 `BatchService.check_auto_transitions()` 与 `recalculate_counters()`。
- 批次驳回将 `review`/`completed` 回退 `pending`；批次 `reset_to_draft` 将全部非 `pending` 回退 `pending`。

## 可见性、列表过滤与 `/tasks/next`

非特权用户的 `GET /tasks` / `GET /tasks/{id}` 受 `scheduler.batch_visibility_clause()` 与 `task_access.assert_task_visible()` 约束：

- `reviewer`：可见 `active` / `annotating` / `reviewing` 批次任务；
- `annotator`：可见 `active`/`annotating`（本人分派或未分派批次）及 `rejected`（本人分派）；
- `super_admin` / project owner：放行。

`GET /tasks` 支持正交过滤参数：`assignee_id`、`reject_reason_type`、`class_name`（`EXISTS` 子查询，列表与计数口径一致）。`/tasks/next`（`scheduler.get_next_task()`）优先返回本人未完成锁任务，否则在 `active`/`annotating` 未标注候选集中按项目采样策略尝试加锁返回（见[派题调度](./scheduler-and-task-dispatch)）。

## 审核流与动作语义

入口位于 `api/v1/tasks/{lifecycle,review}.py`：

- `submit` / `skip`：`pending`/`in_progress` → `review`（`skip` 允许无标注并写 `skip_reason`）
- `withdraw`：标注员在 `reviewer_claimed_at IS NULL` 前将 `review → in_progress`（reviewer claim 后冻结）
- `review/claim`：抢占审核所有权写 `reviewer_id` + `reviewer_claimed_at`
- `review/approve` / `review/reject`：`review → completed` / `rejected`（写 `reject_reason`）
- `reopen`：`completed → in_progress`（`reopened_count += 1`）
- `accept-rejection`：`rejected → in_progress`（保留 `reject_reason`）

审核/重开通知在事务提交后经 `publish_committed()` 发布并复核接收人。

## 邻帧、跨帧传播、直传与编辑锁

- **邻帧查询（`GET /tasks/{id}/neighbors?k=1..20`）**：`labeling_scene.get_neighbors_for_task()` 合并主帧与 `TaskDatasetItemLink`，返回 `prev[]` / `next[]`（按距 cur 由近到远；无 `scene_id` 返空数组，`scene_id` 非空但 `frame_index` 为空返 `409`）。
- **跨帧传播/插值**：`propagate-to-task` / `propagate-batch` / `interpolate-range` 为跨 Task 同步几何延续（有 ego pose 时 `compensate_psr` 运动补偿，详见[标注模块 · 跨帧](./annotation-module#跨帧-propagate-与插值3d-时序)），区别于单任务视频内的异步 AI 追踪 `video/tracks/{id}:propagate`。源/目标须均可见可编辑（`completed` 源需先 reopen）。
- **直传生命周期（`api/v1/files.py`）**：`POST /files/upload-init`（建 `uploading` 占位 + 15 分钟 PUT URL）→ 直传 → `POST /files/upload-complete/{task_id}`（核验后置 `pending` 并排缩略图）→ `GET /files/tasks/{id}/file-url`（按可见性签发）。
- **Task Lock（`POST/DELETE /tasks/{id}/lock[/heartbeat]`）**：防并发编辑（不控制可见性），默认 TTL `300s`（受 `project.task_lock_ttl_seconds` 影响），支持同用户续期、assignee `force_takeover` 与多行残留自动去重清理。

## 测试锚点

优先回归：`test_task_lock_dedup.py`、`test_batch_lifecycle.py` 及 `tasks` 路由测试；改动状态或可见性时同步核对前端 `api/tasks.ts`、`useTaskLock.ts`、`WorkbenchShell.tsx`、`TaskQueuePanel.tsx` 与 `Review/`。
