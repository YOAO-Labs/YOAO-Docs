---
audience: [dev, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 审计月报

`GET /api/v1/audit-logs/monthly-summary?month=2026-10&business_only=true` 只允许团队版超级管理员（个人版 `YOAO_EDITION=personal` 返 `403 team_edition_required`）。`month` 为 UTC 自然月，默认排除 `http.*`；非法或超出在线保留期的月份返回 422。

成功响应保留 `month`、`timezone=UTC`、可空的 `materialized_through`、事件／错误／操作种类总数、完整自然日序列、前十操作、目标类型和角色分布。公开计数仍为整数；空维度使用空字符串，事件数相同按 key 升序，4xx／5xx 计入错误。

Python 负责授权、物化视图与实时分区查询及本地归并，不依赖外部计算进程。SDK `client.audit_logs.monthly_summary()` 与 CLI `yoao audit-logs monthly-summary` 沿用同一公开接口。
