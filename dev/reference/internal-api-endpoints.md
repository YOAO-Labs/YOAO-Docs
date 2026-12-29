---
title: 内部 API 端点
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 内部 API 端点

`/api/v1/internal/*` 面向 Prometheus 服务发现与独立训练执行器，`/api/v1/site-agents/commands/*` 面向跨网络只读站点 Agent（`apps/storage-agent`）。反向代理须隔离外部未授权访问；监控发现端点不进 OpenAPI，训练执行器与站点 Agent 保留在快照中但均需专属凭据。（旧 `registry_ingress` 环境变量同步端点已按 [ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md) 移除，不再保留。）

## 1. Prometheus 服务发现：`GET /api/v1/internal/metrics-targets`

供 `infra/prometheus/prometheus.yml` 的 `http_sd_config`（`ml-backends` 任务）轮询，从 `ml_backend_registry` 动态生成抓取目标（实现见 `apps/api/app/api/v1/internal.py`）：

- **过滤与去重**：包含所有 `state != "disconnected"` 实例（`state="error"` 保留以触发 `MLBackendDown`；带外维护前须先置 `disconnected`）；按 `host:port` 去重（`id` 升序首条胜出）。
- **鉴权**：`METRICS_SD_TOKEN` 非空时校验 `Authorization: Bearer <token>`（`hmac.compare_digest`，缺失/错误返回 401）；为空时免鉴权（依赖内网隔离）。

```json
[
  {
    "targets": ["grounded-sam2-backend:8080"],
    "labels": {
      "service": "grounded-sam2",
      "backend_id": "2c8a4b10-91e4-4d2a-8b15-3a91c08d4211"
    }
  }
]
```

## 2. 训练执行器内部端点（`/api/v1/internal/training/*`）

路由在 `apps/api/app/api/v1/{training_runs,training_previews,training_observability}.py`，共享契约在 `packages/python-sdk/src/yoao_training_contract/`（兼容别名 `training_contract`）。

- **鉴权**：`X-Training-Executor-Token: <token>`，携带由训练节点登记签发的槽位受限凭据（区分 `training` / `preview` 用途，独立于推理插件 Token；训练与预览租约签名密钥由 API 从 `YOAO_MASTER_KEY` 经 HKDF-SHA256 派生，无需手工配置静态环境变量；未启用、已撤权或用途不符均返回 403）。
- **围栏（Lease Fencing）**：所有上报同时校验 `executor_id`、`boot_id`、有效 `TrainingResourceLease` 与活跃 `TrainingAttempt`，防旧进程覆盖状态。

| 方法   | 路径                                                           | 职责                                                                                  |
| ------ | -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `POST` | `/api/v1/internal/training/claim`                              | 上报 `executor_id`/`boot_id`/`claim_id`/`recover_only`/`resource_id`/`runtime`（含 `discovered_local_plugins`）认领实验或试训；服务端复核 DB `enabled`、资格证据、节点归属与实时 `approved_artifact` 摘要，并在响应中同步 `approved_local_plugins` |
| `POST` | `/api/v1/internal/training/attempts/{attempt_id}/heartbeat`    | 上报阶段心跳、续租并返回 `cancel_requested`                                           |
| `POST` | `/api/v1/internal/training/attempts/{attempt_id}/observations` | 批量上报 epoch 指标、系统遥测与脱敏日志块（`seq` 幂等推进）                           |
| `POST` | `/api/v1/internal/training/attempts/{attempt_id}/uploads`      | 申请权重/曲线/混淆矩阵/评估清单的短期预签名 PUT URL                                   |
| `POST` | `/api/v1/internal/training/attempts/{attempt_id}/finish`       | 核验不可变产物清单与摘要后写 `succeeded`/`failed`/`cancelled`                         |
| `POST` | `/api/v1/internal/training/attempts/{attempt_id}/recover`      | 重启后核对原租约分配，恢复或安全收尾未完成 Attempt                                    |
| `POST` | `/api/v1/internal/training/previews/claim`                     | 认领数据增强预览任务（独占节点 CPU 槽）；服务端复核训练器 `enabled`、资格证据、节点归属与本地制品摘要，并同步 `approved_local_plugins` |
| `POST` | `/api/v1/internal/training/previews/{preview_id}/heartbeat`    | 增强预览心跳续租                                                                      |
| `POST` | `/api/v1/internal/training/previews/{preview_id}/uploads`      | 申请预览 PNG 与变换元数据预签名上传 URL                                               |
| `POST` | `/api/v1/internal/training/previews/{preview_id}/finish`       | 提交预览收据与 PNG SHA-256 摘要                                                       |

## 3. 跨网络只读站点 Agent 端点（`/api/v1/site-agents/commands/*`）

路由在 `apps/api/app/api/v1/site_agent_transport.py`，共享协议在 `packages/site-storage/`（`yoao_site_storage.protocol`，详见 [API · 只读站点 Agent](/api/guides/site-agents) 与[存储迁移与站点 Agent 架构](/dev/concepts/storage-migration-and-ops#只读站点-agent-与显式引用副本)）。

- **鉴权**：`Authorization: Bearer <agent_token>` + `X-Agent-Protocol: 1`（分块另带 `X-Command-Digest`、`X-Chunk-Offset`、`X-Chunk-Sha256`）。仅接受一次性配对（`POST /api/v1/site-agents/pair`）签发的 Agent 凭据（校验 `credential_revision` 与到期时间）；撤销/过期凭据仅允许向 `/result`（`retired=True`）补交句柄关闭回执（`closed=true/false`）。

| 方法   | 路径                                               | 职责                                                                                              |
| ------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `POST` | `/api/v1/site-agents/commands/poll`                | 上报 `session_id` 与根句柄观测，长轮询（≤ 15s）租用一条 `probe`/`browse`/`scan`/`read` 命令（租约 ≤ 120s） |
| `POST` | `/api/v1/site-agents/commands/{command_id}/chunks` | `read` 原图分块上传（每块 ≤ 256 KiB `application/octet-stream`）至有界 Redis 中继，校验摘要与偏移 |
| `POST` | `/api/v1/site-agents/commands/{command_id}/result` | 提交结果 JSON（≤ 2 MiB）与句柄关闭证据；分块未齐返 `409 agent_content_incomplete`，核验全量 SHA-256 后返 `applied`/`rejected` |

## 关联文档

- [在线学习与训练体系](/dev/concepts/training-datasets) · [对象存储桶布局](/dev/reference/storage-buckets) · [可观测性总览](/ops/observability/) · [环境变量](/dev/reference/env-vars) · [Runbook · ML Backend 不可用](/ops/runbooks/ml-backend-down)
