---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-19
---

# Scheduler 与派题

`services/scheduler.py::get_next_task()` 是 `GET /tasks/next` 背后的在线派题服务（非 Celery 定时调度器）。当前 React 工作台主链通过 `GET /tasks` 分页后客户端选题再显式申锁，`/tasks/next` 为调度旁路 API。

<ExcalidrawDiagram
  src="/diagrams/shared/workflow/task-dispatch-and-lock.svg"
  alt="在线派题先复用旧锁或过滤、排序最多二十个候选，再逐个尝试占锁；TaskLockService 在单题 advisory lock 下清理过期行、判断接管并用 upsert 创建或续期锁，同时标出旧锁复用和自定义 TTL 尚未端到端的实现边界"
  caption="Scheduler 候选选择、Task Lock 占锁决策与受保护写入边界"
/>

## `get_next_task()` 执行步骤

1. **复用本人旧锁行**：按 `expire_at DESC` 取项目下最近一条本人 lock 行，若对应 task 存在且 `is_labeled == false` 直接返回（当前未过滤 `expire_at > now`，响应本身不替代显式持锁证明）。
2. **可选同 Scene 续派**：若 `Project.prefer_same_scene_continuation` 开启（默认 OFF），先调 `_next_same_scene_task`——查用户在 `scene_continuation_window_min`（默认 `30` 分钟）内最近创建的有效标注所属 `(scene_id, frame_index)`，取同 scene 更大 `frame_index` 首个可分配任务并占锁返回（不独占 scene；无匹配则回落经典采样）。
3. **构造基础候选集**：属于当前 `project_id`、`is_labeled == False`、当前用户无 active annotation、有 batch 时状态须为 `active`/`annotating` 且未 `admin_locked`、多人重叠满足 `total_annotations < maximum_annotations`。
4. **叠加角色可见性（`task_visibility_clause(actor_id)`）**：`super_admin` 与 project owner 跳过角色/分派过滤；其余成员按 `Task.assignee_id` 优先于 `TaskBatch.annotator_id` 过滤（未分批任务仅显式指派者可见；`rejected` 任务被基础候选排除）。
5. **排序策略（`TaskBatch.priority DESC NULLS LAST` 恒为主排序键，未分批任务排在最后）**：

| `Project.sampling` | 二级排序键 |
| :--- | :--- |
| `sequence` | `Task.sequence_order ASC NULLS LAST` → `Task.created_at` |
| `uniform` | `random()` |
| `uncertainty` | 每题最低 `Prediction.score ASC NULLS LAST`（低分优先） |

6. **候选窗口占锁**：取前 `20` 个候选依次调 `TaskLockService.acquire()`（传项目 `task_lock_ttl_seconds`，详见[Task Lock · TTL 与 takeover](./task-locking#ttl-与-takeover)），返回首个成功占锁的任务，全失败返 `None`（收口候选查询与占锁间的 TOCTOU 窗口）。

## 相关文档

- [任务模块](./task-module) · [批次模块](./batch-module) · [Task Lock](./task-locking) · [可见性与权限](./visibility-and-permissions)
