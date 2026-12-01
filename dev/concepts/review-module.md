---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-19
---

# 审核模块

审核由**任务级审核**（单题 `claim`/`approve`/`reject`）与**批次级审核**（整批 `approved`/`rejected`）两层构成，经计数与自动迁移关联（task reject 不会自动把 batch 设为 `rejected`；决策参考 [ADR-0005](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0005-task-lock-and-review-matrix.md)）。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/review-module-map.svg"
  alt="Review 模块关系图，分开表示 task 与 batch 审核，拆分 withdraw、reopen 和 accept rejection 三条恢复路径，并标出 claim、Mask QC、计数、审计与通知规则"
  caption="Review 模块全景：上下两层仅通过 task counters 与自动迁移关联"
/>

## 代码入口与角色权限

| 位置 | 作用 |
| :--- | :--- |
| `api/v1/tasks/{lifecycle,review}.py`、`api/v1/batches.py` | HTTP 入口 |
| `application/{task_lifecycle,task_review,task_submission}.py` | 单题/整批编排、贡献证据、计数、反馈、审计、通知与质检派发 |
| `services/{labeling_tasks,annotation_evidence,batch,scheduler}.py` | 状态写入、贡献者证据、批次校验与 reviewer 可见性 |
| `apps/web/src/pages/Review/ReviewPage.tsx`、`pages/Workbench/modes/useReviewMode.tsx`、`pages/Annotate/AnnotatePage.tsx` | 审核列表、工作台审核策略与整批送审 |

- **Annotator**：标注、`submit`/`skip`/`withdraw`/`reopen`/`accept-rejection`、送审本人 `annotating` 批次；不可 approve/reject。
- **Reviewer**：可见 `active`/`annotating`/`reviewing` 批次；执行 `review/{claim,approve,reject}` 与批次 `reviewing → approved/rejected`。
- **Owner / Super Admin**：可绕过 claim 审核，并执行反向迁移（`approved/rejected → reviewing`、`archived → active`、`pre_annotated → active` 须填 `reason`；`rejected → active` 不强制理由）与 `reset_to_draft`。

## Task 级审核流

完整状态见[Task 状态机](./task-module#task-状态机)：

- **`submit` / `skip`**：`pending`/`in_progress → review`（空 `assignee_id` 补当前提交者，释任务锁、清上轮 reviewer 痕迹；`submit` 跑提交前 Mask QC，`skip` 不跑且写 `skip_reason`；写审计不发通知）。
- **`withdraw`**：仅 `reviewer_claimed_at IS NULL` 时标注员可将 `review → in_progress`；reviewer claim 后冻结。
- **`review/claim`**：抢占审核所有权（独立于 task lock），首次写入 `reviewer_id` + `reviewer_claimed_at`，普通 reviewer 须先 claim 才能 approve/reject。
- **`review/approve`**：`review → completed`（受 Mask QC 新鲜度/阻断项/warning 门禁约束；发 `task.approved`）。前端 `useReviewMode` 同步防重入并在提决策前释编辑锁。
- **`review/reject`**：`review → rejected`（`reject_reason_type` 必填，`reject_reason` 可选；写 `annotation_feedbacks` 并发 `task.rejected`）。
- **`reopen` vs `accept-rejection`**：前者用于 `completed → in_progress`（`reopened_count += 1`、清 reviewer 痕迹、发 `task.reopened`）；后者用于 `rejected → in_progress`（保留 `reject_reason`）。

## 审核贡献者证据与自审拦截

`services/annotation_evidence.py` 维护 `tasks` 三列以驱动项目角色自审拦截（`409`）：

- `annotation_contributor_ids`：标注阶段写操作同事务累积的 actor 集合；`NULL` 表示完整性未知（**具粘性**，新增写入不会把未知收窄为已知；畸形数组亦按未知），`[]` 表示已知为空。跨任务混合锁序边界（导入/插值/scene resume/tracker 接受）在 `no_autoflush` 下取 `FOR UPDATE NOWAIT`，忙返可重试 `409 task_evidence_busy`。
- `review_contributor_ids` / `review_submitter_id`：进入 `review` 时将累积集合、存活标注作者、有效 assignee 与提交者冻结入当前 `review_round_id`；离开 `review` 清空本轮 review 证据，保留 `annotation_contributor_ids`。
- **自审门禁**：非 Owner / Super Admin 命中当前轮 `review_contributor_ids` / `review_submitter_id` 或证据未知时，`review/{claim,approve,reject}` 与审核微调均返回 `409`。审核阶段微调不加入标注贡献者集合；首次审核事实独立保留。

## Batch 级审核流

完整状态见[Batch 状态机](./batch-module#状态机)：

- **`annotating → reviewing`**：无剩余 `pending`/`in_progress`/`rejected` 任务时自动推进，或由标注员手工 `POST .../transition`。
- **整批逐题送审（`POST .../submit-review`）**：`TaskSubmissionWorkflow` 仅处理预收集的 `pending`/`in_progress` 任务，默认每 `200` 题分块提交并派发质检，最后重算批次与写审计（已提交块不因后续块失败回滚）。
- **`reviewing → approved`**：仅改 batch 状态并写 `BATCH_STATUS_CHANGED` 审计（不改 task、不发通知）。
- **`reviewing → rejected`（`POST .../reject`）**：将该批 `review`/`completed` 任务回退 `pending`（保留标注历史），写 `review_feedback`、审计并发 `batch.rejected`。
- **反向迁移**：`approved/rejected → reviewing` 发 `batch.review_reopened`（非本人操作时）；`archived → active` 发 `batch.unarchived`。

## 讨论面板、Issue 图钉与评论批注

工作台右栏 `DiscussionPanel`（见[工作台 Shell · 右栏](./workbench-shell#右栏-ai-检查器-讨论面板)）集成 `comments`、`history`、`issues` 三 tab：

- **Issue 图钉联动**：画布图钉与 `issues` 列表通过 `useActiveIssueStore` 双向联动；视频图钉按 `anchor_position.frame` 显隐并持久化 `video_context`（见[视频问题反馈](../../api/guides/tasks-and-annotations.md#视频问题反馈)），跨任务定位经 `useVideoIssueNavigation` 管理取消与恢复租约。
- **评论画布批注（`canvas_drawing`）**：允许仅含画布批注（body / attachments / canvas_drawing 三者至少其一非空），预览优先级 `hover > composing > pinned`（`useHoveredCommentStore`）。

## 相关文档

- [任务模块](./task-module) · [批次模块](./batch-module) · [批次生命周期（端到端）](./batch-lifecycle-end-to-end) · [反馈收敛与双写对账](./feedback-convergence) · [工作台 Shell 架构](./workbench-shell)
