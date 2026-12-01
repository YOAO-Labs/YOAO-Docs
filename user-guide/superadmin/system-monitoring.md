---
title: 系统监控
audience: [super_admin]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# 系统监控

平台采用 Prometheus + `structlog` 结构化 JSON 日志 + Sentry。超管入口为 `/overview`（运营概览）与 `/admin/health`（系统健康面板，12 秒自动刷新）；存储诊断与容量账目见[存储诊断与容量账目](../datasets/storage-operations)。

## 健康判定阈值与端点

系统健康面板聚合 PostgreSQL、Redis、MinIO、Celery 的状态与延迟：

- **Celery 队列积压**：`length ≥ 25` 判为 `degraded`，`length ≥ 100` 判为 `down`。
- **Worker 心跳超时**：距上次心跳 `≥ 120s` 判为 `degraded`，`≥ 300s` 判为 `down`。

| 服务 | 端点 | 含义 |
| --- | --- | --- |
| `api` | `/health` | DB + Redis + MinIO 连通性（FastAPI lifespan 阻塞会导致 30s 内不可用，见[CI 服务依赖踩坑](../../dev/troubleshooting/ci-flaky-services)） |
| `api` | `/ready` | lifespan 初始化完成 |
| `api` | `/api/v1/admin/system-health` | 超管聚合视图（组件状态、延迟、Celery 队列与 worker 心跳） |
| 模型服务 | `/health` | 模型加载完成，并聚合 GPU / 缓存 / 宿主机信息 |

## 关键 Prometheus 指标

Prometheus 抓取端点：`http://api:8000/metrics`、`http://gpu-host:8001/metrics`。详细 PromQL 见[可观测性](../../ops/observability/)。

| 层级 | 指标 | 说明与参考阈值 |
| --- | --- | --- |
| API | `http_requests_total{status=~"5.."}` | 5xx 错误率（参考告警 >1% / 5min） |
| API | `http_request_duration_seconds` (P95) | API 延迟（参考告警 >1s / 5min） |
| API | `db_pool_used` / `db_pool_size`、`redis_pool_used` | 连接池水位（DB 持续 >80% 告警） |
| Worker | `celery_queue_length{queue}` | 各队列待处理 + 执行中任务数（Gauge） |
| Worker | `celery_worker_heartbeat_seconds{worker}` | Worker 上次心跳距今秒数（Gauge） |
| Worker | `ml_backend_request_duration_seconds{backend_id, outcome}` | 模型服务调用耗时 Histogram（`outcome="success"\|"error"`） |

> 平台**不暴露** `celery_tasks_total`、`celery_task_duration_seconds` 或 `prediction_job_failed_total`；预标作业状态分布须查 `async_jobs` 表。

### 模型服务（grounded-sam2-backend 容器） {#ml-backend-grounded-sam2-backend-容器}

模型服务自定义指标由容器自身暴露，常见 GPU 使用率/显存/温度（`/health.gpu_info`）、模型缓存命中率（`/health.cache`）与容器 CPU/内存（`/health.host`）经健康面板聚合。

## 日志排查、容量经验与备份策略

```bash
# 按 job_id 追踪 worker 全链路
docker logs ai-annotation-platform-celery-worker-1 2>&1 | grep <job_id>
# 筛选 API 5xx
docker logs ai-annotation-platform-api-1 2>&1 | jq 'select(.status>=500)'
```

- **容量参考**：每标注员日均 200 任务约 ~1 req/s 长尾 API 流量；单 GPU 并发 4 推理稳定；Postgres 连接池建议 `(worker concurrency + api concurrency) × 1.5`。
- **备份边界**：
  - **PostgreSQL**：每日 `pg_dump` + WAL 归档（必保）。
  - **对象存储与受控位置**：按[一致备份与隔离恢复](/ops/deploy/storage-recovery)执行元数据与对象一致性备份。
  - **Redis / SAM 缓存**：可丢弃，无需备份。

服务拓扑见[部署拓扑](../../dev/concepts/deployment-topology)。
