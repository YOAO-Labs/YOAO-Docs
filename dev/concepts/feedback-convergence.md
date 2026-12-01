---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-24
---

# 反馈收敛与双写对账

ADR-0027 将历史上分散在 `bug_reports`、`annotation_comments`、`tasks.reject_reason` 与像素锚点 issue 的反馈收口到统一表 `annotation_feedbacks`（`anchor_type` ∈ project/task/annotation/pixel，`kind` ∈ issue/comment/reject/bug）。当前处于「双写稳定期」：三条旧写路径经 `FeedbackService.mirror_*` 同事务双写，切单源前由每日对账任务持续证明零漂移。

<ExcalidrawDiagram
  src="/diagrams/shared/workflow/feedback-reconciliation-guard.svg"
  alt="bug report、标注评论和任务驳回在原业务事务中镜像到 annotation_feedbacks，定时任务逐源按业务键与分组行号定位缺失，并在漂移时审计、通知和告警的迁移门禁"
  caption="反馈双写对账：检测应镜像旧行的缺失，为切单源提供长期零漂移证据"
/>

## 双写对账机制

- **代码入口**：`services/feedback_reconcile.py::compute_feedback_drift`、`workers/feedback_reconcile.py::reconcile_annotation_feedback`（Beat 每日 **03:00 UTC** 调度，避开 03:30 分区维护）、`services/feedback.py`（`mirror_*`）。
- **逐源业务键匹配**：直查 `annotation_feedbacks`（不走 `v_annotation_feedback_unified`；排除 `bug_reports.project_id IS NULL` 的无项目 BUG 与原生写入的 pixel issue）。对同一业务键下旧行计算 `ROW_NUMBER()` 并与对应 mirror 行的 `COUNT(*)` 比对，保证 N 条相同旧行仅镜像 M 条时精确报出 N−M 个 `missing_ids`（不自动 backfill，不检孤立多出镜像）。
- **漂移告警（`total_missing > 0`）**：写 `AuditAction.FEEDBACK_RECONCILE_DRIFT` 审计、向全体 `super_admin` 发不可静音通知 `feedback.reconcile_drift`（payload `{total_missing, missing_by_source}`）并输出 `log.warning`（配合 `[ADR-0027 double-write]` 日志关键字排障）。

## 报告附件独立存储归属（`bug_attachment_uploads`）

- 每次上传分配独立 UUID、固定 `bug-report-attachments/{owner_id}/{upload_id}.{png|jpg|webp}` 键与 `storage_ref`（无用户/报告外键，不随用途切换漂移）。
- 状态仅单向推进 `pending → ready → retired`（`ready → ready` 时允许首次绑定报告，之后不可改绑）；固定 `180 天`保存期限不随下载/绑定延长。
- 接受 `≤10 MiB`、≤4,000 万像素的 PNG/JPEG/WebP 原始字节（不重编码），条件创建 + 完整回读校验 SHA/大小，读取经 HEAD + `If-Match` GET + 末次 HEAD 校验。

## 相关文档

- [ADR-0027 反馈统一表](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0027-annotation-feedback-unified-table.md) · [审计与通知](./audit-and-notifications#反馈统一表-adr-0027) · [审核模块](./review-module) · [工作台 Shell 架构](./workbench-shell)
