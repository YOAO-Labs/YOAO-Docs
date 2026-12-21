---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-20
---

# Task Lock

Task lock 是工作台并发编辑互斥层（不控制页面可见性，也不等同于任务状态机）。真值位于 `apps/api/app/services/task_lock.py` 与 `api/v1/tasks/locks.py`（[ADR-0005](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0005-task-lock-and-review-matrix.md)）。

<ExcalidrawDiagram
  src="/diagrams/shared/workflow/task-dispatch-and-lock.svg"
  alt="在线派题先复用旧锁或过滤、排序最多二十个候选，再逐个尝试占锁；TaskLockService 在单题 advisory lock 下清理过期行、判断接管并用 upsert 创建或续期锁，同时标出旧锁复用和自定义 TTL 尚未端到端的实现边界"
  caption="Scheduler 候选选择、Task Lock 占锁决策与受保护写入边界"
/>

## 核心操作语义

- **`acquire`**：唯一键为 `(task_id, user_id)`（非单 `task_id`），在单题 PostgreSQL advisory lock 内读取全部行、清理过期/多用户残留、判定 stale 或 assignee `force_takeover`，以 `INSERT ... ON CONFLICT` 占锁并最多对 deadlock/serialization failure 整事务重试 `3` 次。
- **`heartbeat` / `release` / `cleanup`**：活跃会话定期推后 `expire_at`；切题/送审释放锁；过期行由 acquire/读锁/写守卫顺手清理（`/tasks/next` 开头复用旧锁行分支未过滤 `expire_at` 属已知边界，前端进题后仍显式调 lock 端点）。

## 并发写入与固定加锁顺序

- **账号状态与凭据副作用**：写路径先 `require_active_task_actor` 锁用户共享行；减少活跃超管的写入先取全局最终超管 advisory fence 再按 UUID 序锁 User。管理员/离职流程在提交前递增凭据 `generation`（提交失败不降回）；自助注销到期仅软删不推 `generation` 也不转任务（due worker 用 receipted pages + `SKIP LOCKED` 排空）。
- **人员交接**：按操作者 → 目标 → 接收人锁序使用 `NOWAIT` 行锁与非阻塞 advisory lock，遇在途写入立返 `409` 避免死锁。
- **标注幂等创建**：`Idempotency-Key` 在 Task 行锁下以 `(task_id, actor_id, idempotency_key)` 写入 `annotation_operations`；浏览器端配合 Web Locks 跨标签页串行。
- **目录引用 Task 写锁序**：`account → membership → task edit advisory → Task`（advisory 先于 Task 避免与派发插入 `task_locks` 形成等待环），持锁核对固定摘要。
- **多对象 Mask 固定锁序（严禁调换）**：
  `Task` 行 → `task edit advisory` / `task_locks` → 视频 `segment` → 按 `object_key` 排序的 RLE advisory → `RasterMaskUpload` → 按 UUID 排序的范围 `Annotation`。
  RLE GC 按 `RLE advisory → RasterMaskUpload` 两事务先删库记录、再重持 RLE 锁复查引用后删对象。

## TTL 与 takeover

- 默认 `DEFAULT_TTL = 300s`，前端每 `60s` heartbeat。成功响应保留 `status: "renewed"`，并给出数据库更新后的 `expire_at`。只有仍持有该锁的任务会话可以应用返回值。切题、释放或暂停后到达的响应不得恢复旧锁。
- **已知边界**：仅 `scheduler.get_next_task()` 首次 acquire 传入 `project.task_lock_ttl_seconds`；显式 `POST /tasks/{id}/lock` 与 `heartbeat` 当前固定回退 `300s`；自动接管阈值固定为 `DEFAULT_TTL / 2 = 150s`。
- 与 scheduler 联动：经典路径最多尝试前 `20` 个候选，按「首个实际 `acquire` 成功者返回」收口 TOCTOU 窗口。

## 相关文档

- [Scheduler 与派题](./scheduler-and-task-dispatch) · [任务模块](./task-module) · [状态机总览](./state-machines)
