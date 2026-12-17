---
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-17
---

# 失败预测排查

本页补充超管在 `/ai-pre/failures`（跨项目失败预测诊断与外部预测导入）及 `/ai-pre/jobs?status=failed`（旧书签 `/model-market?tab=failed` 自动跳转）进行重试治理与告警配置的规则。项目级操作与候选边界见[AI 任务与失败恢复](../workflows/failed-prediction-recovery)。

## 常见根因速查

| 错误信号 | 排查方向 |
| --- | --- |
| `Connection refused` / `Name resolution` | [容器网络与 loopback](../../dev/troubleshooting/container-networking) |
| `TypeError: ... unexpected keyword argument` | worker 镜像/代码陈旧，见[Docker rebuild vs restart](../../dev/troubleshooting/docker-rebuild-vs-restart) |
| 模型服务 `422` / `400` | prompt 格式异常（工作台一键预标会自动用项目 alias 拼 prompt，避免空 prompt 触发 DINO 422） |
| `Timeout` | 模型推理过慢，核对监控 P95 与并发上限 |
| `401` / `403` | 模型服务 Token / 托管认证不匹配 |
| 任务显示 `succeeded` 但画布无候选 | [Schema 适配器陷阱](../../dev/troubleshooting/schema-adapter-pitfalls) |

## 诊断定位步骤

1. **区分阻塞阶段**：对照 `async_jobs` 时间戳——`created_at → started_at` 偏长说明 broker/worker 拥堵；`started_at → completed_at` 偏长说明推理超时。
2. **区分失败类型**：普通异常展示异常类型与消息；GPU 仲裁拒绝返回稳定 `gpu_*` 错误码，可在异步作业结果 `gpu_arbiter_failures` 中查看 HTTP 状态与建议重试窗口（区分容量、并发、drain 超时或账本不可用）。
3. **集中故障分流**：单服务集中失败优先检查对应模型容器日志；跨多服务同时失败查 worker、Redis 与容器网络。必要时按 `job_id` 检索 worker 日志并用同 prompt + 样本图直调 `/predict` 复现。

## 重试、批量重跑与放弃规则

失败预测**不会自动重试**（防止故障雪崩）：

- **单条重试上限**：每条 `failed_prediction` 最多累计 **3 次失败重试**（`MAX_RETRY_COUNT = 3`），超限返 `HTTP 409`。**临时输入等待、写锁竞争与恢复已保存输出不扣次数**；放弃再恢复**不重置**已用次数。重试先落库 `prediction_retry` 作业再投递（HTTP 202），触发 `failed_prediction.retry.started` 及终态 `job.completed` / `job.failed` 通知。
- **批量重跑**：需重跑整批时，先在项目数据页重置批次 `pre_annotated` 标记再重新发起预标。
- **放弃与恢复**：放弃为软删除（写入 `dismissed_at`），默认隐藏但可通过「显示已放弃」恢复；只要未达 3 次上限且未在排队即可继续重试。重复放弃/恢复均幂等，分别记录 `failed_prediction.dismissed` / `failed_prediction.restored` 审计事件。

## Prometheus 监控指标

预测失败监控应使用 Histogram 指标 `ml_backend_request_duration_seconds{backend_id, outcome="error"}`（如 `rate(ml_backend_request_duration_seconds_count{outcome="error"}[5m])`）。**平台不存在 `prediction_job_failed_total` 指标**，详见[可观测性](../../ops/observability/)。
