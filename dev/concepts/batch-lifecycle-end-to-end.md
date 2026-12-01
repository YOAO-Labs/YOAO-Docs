---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-19
---

# 批次生命周期（端到端）

本页按一条真实批次从建批到归档/重置的端到端流转，标出自动推进、手工迁移与现存实现断点。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/batch-lifecycle-end-to-end.svg"
  alt="Batch 从 owner 创建分派、激活、可选 AI 预标、task 自动回写、送审、整批退回到归档和重置的端到端生命周期"
  caption="Batch 端到端主链：区分自动推进、batch-only 手工迁移与带 task 副作用的业务退回"
/>

## 参与者与阶段流转

| 阶段 | 触发入口与关键副作用 | 易踩坑 / 现存断点 |
| :--- | :--- | :--- |
| **1. 创建与分派** | `POST /batches` 建空 `draft`；`/batches/split` 挂任务。PATCH / distribute / bulk-reassign 将 `annotator_id`/`reviewer_id` 级联回写 task。 | `split` 直接带人时 `_assign_tasks` 仅写 `task.batch_id`，不级联 task assignee/reviewer。 |
| **2. 激活（`draft → active`）** | owner 手工触发，要求非空（bulk activate 与 Web UI 另要求已分派 annotator）。常规派题仅选 `active`/`annotating`。 | 未分批或 `draft` 批次不进入常规生产可见性。 |
| **3. 人工标注或 AI 预标** | 纯人工：首个有效标注推 `task: pending → in_progress` 并自动推 `batch: active → annotating`。<br>AI 预标：`POST /projects/{id}/preannotate` 完成后（指定 `batch_id`、非全失败、仍为 `active`）由 worker 直接置 `pre_annotated`（不发 `BatchService.transition` WS/审计）。 | **接管断点**：普通 assigned annotator 看不见 `pre_annotated` 批次，需 owner/`super_admin` 从 `/ai-pre` 深链先产首标或转 `annotating`；`execution_unit=frame` 不推进 batch。 |
| **4. 自动推进** | `AnnotationService._update_task_stats()` 仅在实际触发 `pending ↔ in_progress` 翻转时调用 `BatchService.check_auto_transitions()`：`in_progress`/`rejected` 出现推 `annotating`；无剩余 `pending`/`in_progress`/`rejected` 推 `reviewing`。 | `admin_locked=True` 跳过自动推进；`reviewing` 不会被自动反推回 `annotating`。 |
| **5. 送审与审核** | 单题 submit 消掉最后 blocker 自动进 `reviewing`；`POST /batches/{id}/submit-review` 逐题送审全部 `pending`/`in_progress`（`rejected` 需先 `accept-rejection`）。reviewer 可单题 `approve/reject` 或批次 `reviewing → approved`。 | `reviewing → approved` 仅改 batch 状态，不强制校验每题已 `completed`。 |
| **6. 驳回与重开** | 专用 `POST /batches/{id}/reject` 接受 `active`/`annotating`/`reviewing`，将 `review`/`completed` 任务回 `pending`、保留标注历史、写 `review_feedback` 并发 `batch.rejected`。owner 反向迁移 `approved/rejected → reviewing`（须填 `reason`，发 `batch.review_reopened`）或 `rejected → active`（不要求 `reason`）。 | 通用 `transition(target=rejected)` 仅改状态不退任务也不发通知；`bulk_reject` 会额外置 `is_labeled=False`（副作用差异待收敛）。 |
| **7. 归档、重置与删除** | 归档（`archived`）不删任何数据（`draft`/`reviewing` 不可直归档），可 `archived → active`。<br>`reset_to_draft` 与 `delete(force=True)` 共用 `_reset_and_clean_batch_tasks` → `clean_task_predictions`（任务全回 `pending`、清锁与预测、软删 `prediction_based` 标注、保留手工标注；`delete(force=False)` 有活动工作返 `409 batch_has_active_work`）。 | `reset_to_draft` 不清 batch assignment 或 `admin_locked`。 |

## 端到端回归路径与检查清单

典型联动路径：`建批/分派 → active → AI 预标 (pre_annotated) → owner 首次接管产生首标 (annotating) → 逐题/整批送审 (reviewing) → 专用 reject (rejected) → owner 激活 (active) → 重做送审 → approved → archived/reset`。

改动批次生命周期时同步检查：`services/batch.py`、`api/v1/{batches,tasks/}.py`、`services/{annotation,scheduler}.py`、`workers/tasks.py`、前端 `BatchesSection.tsx`、`ReviewPage.tsx`、`AnnotatePage.tsx`、`AIPreAnnotate/`。

## 相关文档

- [批次模块](./batch-module) · [任务模块](./task-module) · [审核模块](./review-module) · [AI 预标注接管](./ai-preannotate-handoff)
