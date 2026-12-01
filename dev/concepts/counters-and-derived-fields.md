---
title: 计数与派生字段
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-26
---

# 计数与派生字段

系统中的任务/批次/项目计数为**查询性能优化的物化缓存**，排查一致性时始终以底层 `tasks` / `annotations` 为真值源。

<ExcalidrawDiagram
  src="/diagrams/shared/workflow/derived-state-propagation.svg"
  alt="Annotation 和 Prediction 事实分别更新 Task 物化字段，Task 状态变化有条件地触发 Batch 自动迁移与计数重算，Project 计数直接扫描项目 Task，Dashboard、Scheduler 与工作流判断各自读取不同层"
  caption="事实、Task 投影、Batch/Project 物化缓存与下游消费者"
/>

> **关键边界**：`_sync_project_counters()` 直接按 `Task.project_id` 扫描而非对 Batch 计数求和（`batch_summary` 另查 `TaskBatch`）；Batch 与 Project 计数是同一批 Task 事实的两套独立物化视图。

## 各层级口径与写入口

| 层级 | 字段 | 真值口径与写入入口 |
| :--- | :--- | :--- |
| **Task** | `total_annotations`、`is_labeled` | `AnnotationService._update_task_stats()`：统计 `is_active=True AND was_cancelled=False`；`>0` 置 `is_labeled=True` 并推 `pending → in_progress`，归零回 `pending`（仅实际翻转且有 batch 时触发 `BatchService.check_auto_transitions()` + `recalculate_counters()`） |
| **Task** | `total_predictions` | `PredictionService` 回写 AI 候选数缓存（不等同于人工接管） |
| **Batch** | `total_tasks`、`completed_tasks`、`review_tasks`、`approved_tasks`、`rejected_tasks` | `BatchService.recalculate_counters()` 直接扫描 `tasks`（`completed` 同时写入 `completed_tasks` 与 `approved_tasks`；无持久化 `in_progress_tasks`） |
| **Project** | `total_tasks`、`completed_tasks`、`review_tasks`、`in_progress_tasks` | `BatchService._sync_project_counters()` 直接按 `Task.project_id` 统计 |

## 触发重算的五类路径

1. **标注写入**：create / accept prediction / delete 引发 `pending ↔ in_progress` 翻转时链式重算 Batch 与 Project。
2. **Task 审核流**：`submit` / `skip` / `withdraw` / `review/{approve,reject}` / `reopen` / `accept-rejection` 经 `Task{Lifecycle,Review,Submission}Workflow` 与 `LabelingTaskService` 回写并重算（整批送审分块提交后最后重算批次）。
3. **Batch 管理**：`reject_batch` / `reset_to_draft` / `split` / `delete` / `bulk_*`。
4. **Dataset 与清理（高发遗漏点）**：建题增量维护 `Project.total_tasks`；`unlink_dataset_from_project` 调 `recalculate_unlink_counters`（删因解绑变空的非默认批）；`delete_source_less_tasks` 调 `recalculate_source_less_task_counters`。
5. **非持久化即时聚合**：
   - **数据集工作台（`services/dataset_workbench.py::workbench`）**：不读 `Project` 缓存列，按当前用户在各关联项目的角色复用 `apply_task_visibility` 单 SQL `UNION ALL` 即时统计可见任务数（不同角色视角数字不同属预期行为）。
   - **绩效派生指标（`/me/performance`、`/admin/people/{user_id}`）**：`reject_reason_breakdown`（按 `Task.reject_reason_type`）、`class_distribution`（top-N 类别占比）、`first_pass_yield`（`reopened_count == 0` 占比，依赖 Task `reopened_count`；无样本返 `null`）。

## 常见修改落点

- 标注计数：`services/annotation.py`；预测计数：`services/prediction.py`；批次/项目重算：`services/batch.py`；解绑/孤儿清理：`application/{dataset_deletion,project_task_cleanup}.py`；看板与绩效：`api/v1/dashboard/`、`services/project_performance.py`。

## 相关文档

- [任务模块](./task-module) · [批次模块](./batch-module) · [项目成员绩效数据](./project-performance) · [批次生命周期（端到端）](./batch-lifecycle-end-to-end) · [Scheduler 与派题](./scheduler-and-task-dispatch)
