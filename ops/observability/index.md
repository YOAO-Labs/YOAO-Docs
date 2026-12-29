---
title: 可观测性 / 运维监控
audience: [ops, dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 可观测性 / 运维监控

FastAPI `/metrics` 暴露 Prometheus 指标。管理员可在 `/admin/health?tab=performance` 查看推理资源，超级管理员还可在服务健康视图查看 DB、Redis、S3（RustFS / MinIO，健康探针路径保留 `/health/minio`）和 Celery 探测。

## 核心指标与隐私边界

| Metric | 类型 | Labels | 用途 |
| --- | --- | --- | --- |
| `http_requests_total` / `http_request_duration_seconds` | Counter / Histogram | `method`, `path`（路由模板，未匹配归 `/api/unmatched`）, `status_code` | QPS / 错误率 / 延迟分位 |
| `ml_backend_request_duration_seconds` | Histogram | `backend_id`, `outcome` | ML Backend 调用延迟 |
| `celery_queue_length` / `celery_worker_heartbeat_seconds` | Gauge | `queue` / `worker` | 队列堆积 / worker 心跳年龄 |
| `raster_mask_content_operations_total` / `_errors_total` | Counter | `operation`（`load/store/verify`）, `outcome` / `reason`（9 个固定原因） | Mask 内容读写校验结果与错误分类 |
| `raster_mask_active_geometries` | Gauge | `kind`（`annotation/prediction`） | 活跃图片 Mask 库存（健康巡检与 GC 刷新） |
| `mask_ai_operations_total` / `mask_ai_phase_duration_seconds` | Counter / Histogram | 低基数受控词表（`operation/prompt_family/output_geometry/candidate_count/decision/fallback_reason/outcome`；`phase`: `upload/inference/decode/encode/commit`） | Mask AI 成功 / 冲突率与分阶段耗时 |
| `mask_ai_correction_jobs` / `_oldest_age_seconds` / `_staged_mask_references` / `_accept_decisions` / `_oldest_expired_decision_age_seconds` | Gauge | `status` / `job_kind` / `state` | 视频纠错库存、待审引用（>24h GC 释放）与幂等快照积压 |

- **隐私边界**：Prometheus label 严禁携带 `task_id` / `annotation_id` / `prediction_id` / `object_key` / 提示正文；普通日志不记录图片、RLE counts、scribble 点集或 logits；`mask_input_next` 为 5 分钟 Fernet 短期令牌不落库。
- **Raster Mask 预置告警**：`RasterMaskContentCorruption`（校验错误 5m）、`RasterMaskStorageUnavailable`（存储错误 5m）、`RasterMaskInventoryMetricMissing`（库存序列缺失 15m）。
- **常用查询**：`sum by (operation, reason) (rate(raster_mask_content_errors_total[5m]))`、`raster_mask_active_geometries`。

## 启动与生产接入

```bash
docker compose --profile monitoring up -d prometheus grafana
# Prometheus http://localhost:9090 · Grafana http://localhost:3001 (dev 默认 admin/admin)
```

Grafana 自动加载数据源（`infra/grafana/provisioning/`）与仪表盘 `Anno Overview`（`infra/grafana/dashboards/anno-overview.json`）、`ML Backends`（`ml-backends.json`）。生产建议使用独立 Prometheus / Grafana 实例，直接 import JSON 并参考 `infra/prometheus/prometheus.yml` 配内网 target。

## ML Backend GPU 自动发现与告警

- **HTTP SD 自动发现**：`ml-backends` job 定期拉取 `GET /api/v1/internal/metrics-targets`（源表 `ml_backend_registry`，`state != disconnected`，可选 `METRICS_SD_TOKEN` Bearer 鉴权），新注册 backend 自动纳入。跨网段 GPU 机可改用 static target；dev 下 `uvicorn` 须绑 `0.0.0.0:8000` 供容器经 `host.docker.internal` 抓取。
- **GPU 指标**：`gpu_utilization_percent`、`gpu_memory_{used,total}_mb`、`gpu_temperature_celsius`、`gpu_power_watts`、`inference_latency_seconds`、`embedding_cache_{hits_total,misses_total,size}`、`container_{cpu,memory}_percent`、`video_tracker_*`、`mask_ai_backend_inference_{total,seconds}`。用 `service` 标签区分来源。管理页的[推理性能监控](/dev/concepts/perfhud)按设备归并共享读数。
- **内置告警（`infra/prometheus/alerts.yml`）**：`MLBackendDown`（`up==0` 5m）、`GPUMemoryHigh`（>90% 10m）、`InferenceLatencyHigh`（P95 >10s 10m），由 `alertmanager`（9093）接收；生产邮件中继配置见[生产邮件与告警](/ops/deploy/docker-compose#production-mail)，排障见[ML Backend 不可用](/ops/runbooks/ml-backend-down)。
- **建议补充告警**：
  - API p99 > 1s（5m）：`histogram_quantile(0.99, sum by (le)(rate(http_request_duration_seconds_bucket[5m]))) > 1`
  - ML 失败率 > 10%（5m）：`sum(rate(ml_backend_request_duration_seconds_count{outcome="error"}[5m])) / sum(rate(ml_backend_request_duration_seconds_count[5m])) > 0.1`
  - Celery 队列 > 200（10m）：`celery_queue_length > 200`；Worker 离线 > 2m：`celery_worker_heartbeat_seconds > 120`

## 实例模型池、服务池路由与 GPU 仲裁观测

> **术语区分**：`/health.pool` 是单实例内部权重驻留池（详见 [Inference Protocol v2](/plugins/protocols/inference-v2#_4-2-运行时观测、-health-pool-与-post-warmup)）；服务池（`ml_backend_service_pools`）是跨实例请求路由逻辑边界（[ADR-0050](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0050-ml-backend-service-pools-and-request-routing.md)、[ADR-0051](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0051-model-market-observability-information-architecture.md)）。

- **服务池权威读模型**：
  - `GET /admin/ml-integrations/topology`（`PROJECT_ADMIN` + `SUPER_ADMIN`，按角色裁剪）
  - `GET /admin/ml-integrations/runtime-snapshot`（仅 `SUPER_ADMIN`）：返回 `topology / router_ledger / health / gpu / residency` 独立 freshness 信封（`gpu`/`residency` 恒 stale 需经 `/observe` 单查）；路由账本走 Redis `ml-router:v1`（`enforce` 下 Redis 不可达 fail-closed 返 `503 ml_backend_router_unavailable`）。
  - 成员 `traffic_state`：`active / draining / disabled`；移除 / 删除成员须 `router=enforce` + `draining` + 新鲜账本 `inflight=0`。
- **GPU 显存仲裁观测**：
  - `observe` 模式输出结构化 `gpu_arbiter_shadow_decision`（`would-admit|would-evict|would-reject`，`authoritative=false`，旁路超时 fail-open）。
  - `GET /api/v1/admin/ml-integrations/gpu-resources` 返回 `rollout_enabled`、逐资源 `rollout` 状态（`off/promoting/enforcing/demoting/blocked`）与 Redis `runtime` 账本（`durable_domain_matches=false` 或 `corrupt/unavailable` 均 fail-closed）。每轮健康扫描输出 `gpu_arbiter_resource_repair` 日志（50s 批次总限、最多 4 路并行、45s 均分预算；tombstone completion receipt 保留 7 天）。

## 存储与数据集运维观测

- **平台桶快照与分类（`GET /api/v1/storage/buckets`）**：只读返回最近 `storage_usage` 盘点结果（无在线 HEAD/LIST）、6 类归属小计 `breakdown`、26 类生产者增量账目 `accounting` 与对账摘要 `reconciliation`（未知保持 `null`/`partial` 不渲染为 0）。
- **15 分钟停滞提示（已并入 `0001` 基线，原 `0259`）**：扫描 / 登记 / 质量 / 盘点 / 迁移复制等长任务超 15 分钟未推进时展示停滞提示（不自动释放物理许可）。
- **每日 UTC 回源率（原 `0261`）与去重故障状态（原 `0249`）**：`GET /api/v1/storage-locations/{id}/faults` 返回当日 UTC `original_read` / `preview_generate` 成功率与按范围去重的 `active/recovered` 故障（仅状态转换记 `storage.fault` / `storage.fault.recovered` 审计）。详见[受控存储位置 API](/api/guides/storage-locations)。

## 关键文件索引

| 主题 | 路径 |
| --- | --- |
| Metrics / Raster Mask / 健康聚合 | `apps/api/app/observability/{metrics,raster_mask,mask_ai}.py` · `apps/api/app/api/v1/admin_system_health.py` |
| HTTP SD 端点与路由诊断 | `apps/api/app/api/v1/internal.py` · `apps/api/app/services/ml_routing/{diagnostics,metrics}.py` |
| Prometheus / Alertmanager / Grafana | `infra/prometheus/{prometheus,alerts}.yml` · `infra/alertmanager/alertmanager*.yml` · `infra/grafana/` |
| Sentry 初始化与 `/metrics` 挂载 | `apps/api/app/main.py`（`_sentry_before_send` 与 `@app.get("/metrics")`） |
