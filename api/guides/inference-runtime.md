---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-17
---

# Inference 私有运行配置

单个 Inference 凭据进程承接模型 HTTP、不可变推理结果、流水线/ROI 算法、后端控制、健康观察、Registry 环境同步、Workspace 探测、持久路由与 GPU 权威；公开 `/api/v1`、认证、项目权限与最终 Labeling 写入仍归原调用方。未配置或提供方失败即返 `unavailable`，**不回退本地私表、旧客户端或 CPU**。

## 能力与环境变量 Selector

部署时各启用 URL 指向同一 Inference origin，但**每个端点使用独立 bearer**（直接值与 `_FILE` 互斥，端点间禁止混用；API 不挂载 owner DSN、存量后端 token 或 GPU 签名私钥）：

| 能力 | API / worker selector | 私有端点 |
| --- | --- | --- |
| 命名流水线 | `INFERENCE_PIPELINES_URL` / `_TOKEN(_FILE)`（留空可借 caller 事务） | `/v1/pipelines/{execute,query,status}` |
| Workspace 探测 | `INFERENCE_BACKEND_PROBE_URL` / `_TOKEN(_FILE)` | `/v1/backends/probe` |
| 健康观察 | `INFERENCE_HEALTH_OBSERVATION_URL` / `_TOKEN(_FILE)` | `/v1/backends/health-observation` |
| 环境同步 | `INFERENCE_REGISTRY_INGRESS_URL` / `_TOKEN(_FILE)` | `/v1/registry/{env-sync,env-sync-status}` |
| 路由 | `INFERENCE_ROUTING_URL` / `_TOKEN(_FILE)` | `/v1/routes/*` |
| 模型执行 | `INFERENCE_MODEL_EXECUTION_URL` / `_TOKEN(_FILE)` | `/v1/model-execution/execute` |
| 后端控制 | `INFERENCE_BACKEND_CONTROL_URL` / `_TOKEN(_FILE)` | `/v1/backends/control` |
| GPU 权威 | `INFERENCE_GPU_URL` / `_TOKEN(_FILE)` | `/internal/inference/gpu/v1/*` |

- **专用 PostgreSQL LOGIN**：先跑迁移、`pg-module-owners-grants.sql`、`pg-lan-production-grants.sql`，再按 `infra/docker/pg-inference-grants.sql` 各分节（`-v grant_<cap>=1` / `-v grant_owner=1`）为 18 个闭合 profile 授权（含 `setup`/`health_observation`/`execution`/`gpu_authority`/`gpu_collector` 等，拒绝超级权限、表/序列访问或合账号）。

## 启动私有 HTTP Runtime {#inference-compose}

```sh
docker compose --project-directory . --env-file /path/to/inference.env \
  -f infra/compose/docker-compose.inference.yml up -d --build --wait inference
```

- **Secret 挂载**：在 owner env 中配置 28 个 `INFERENCE_RUNTIME_*_FILE`（18 个 DSN、8 个 bearer、1 个 GPU Redis 身份、1 个 Ed25519 私钥环，UID/GID `10008` 只读挂载）。`GET /health` 要求 8 项能力全部就绪；容器只读根文件系统、32 MiB `/tmp`、仅回环发布；`INFERENCE_MAX_CONCURRENCY` 默认 8（满载直拒）。CPU-only 新环境设 `GPU_ARBITER_MODE=off`、`GPU_ARBITER_ROLLOUT_ENABLED=false`、`GPU_ARBITER_RESOURCES_JSON={}`（仍须保留完整 DSN/Redis/签名配置）。
- **开发接入**：复用已核验镜像叠 `infra/compose/docker-compose.inference-development.yml`（`--no-build`）；开发 Celery 叠 `infra/compose/docker-compose.inference-workers-development.yml`（按 `default`/`gpu`/`cpu`/`gpu-control` 各配私有目录与 token）。
- 部署验证使用上面的 `--wait` 命令检查实际配置的服务就绪。要单独回归探测、健康观察和 registry 准入，在应用仓库根目录运行 `uv run --directory apps/inference --extra test --extra runtime pytest -q tests/test_probe.py tests/test_health.py tests/test_registry_ingress.py`。

## 权限、事务、Workspace 探测与健康写回

- 路由准入仅传 `pool` 或 direct `registry` 其一（已选实例用 `required_instance_id`）；模型请求只发一次，不确定响应不自动重试；`PUT /api/v1/project-pipelines/{id}` 传 `stages: null` 返 `422`。

### Workspace 的后端能力探测

Workspace 仅传 `registry_id`、`probe_subject`、timeout 与 `CapabilityLimits` 至 `INFERENCE_BACKEND_PROBE_URL`；Inference 请求 `/setup` 返回绑定后的 modalities（不泄露 URL/auth；owner 失败返 `503`，真实 backend setup 失败保持 `null` fail-open）。

### 健康观察与环境同步

- `/health` 与条件 `/setup` 在 Inference owner 内执行，密封证据回调用方 UOW 复核锁序（`registry → resource → promotion barrier → membership`）写回（慢观察不覆盖新结果）。同事务原生健康数据边界为 `yoao_inference_health_data_v1`（生产 LOGIN `yoao_inference_health_data_client`）。
- 启动环境同步经 `INFERENCE_REGISTRY_INGRESS_URL` 实测 `/setup` 后单事务协调 Registry 与 singleton pool（不确定响应查 status 不重发）。

## 持久路由执行权

`/v1/routes/{command,status,runtime,quiescence,retire,retirement-status}` 共用 routing bearer；Native 持有准入与连续性权威（Redis circuit 仅作诊断）。

### 为直连实例建立路由连续性 {#route-continuity}

`ML_BACKEND_ROUTER_MODE=enforce` 下，未绑定直连实例首次预测返 `503 continuity_unverified`：

1. 确认目标实例无在途工作且实现 `/v1/yoao-routing/control`（仅实现旧 `/v1/aap-routing/control` 不兼容；后端配 `ROUTE_REGISTRY_ID` 与单一插件令牌文件 `YOAO_PLUGIN_TOKEN_FILE`）。
2. 平台运维方保存固定 `ROUTING_CONTROL_ID`（UUID），使用 `yoao-inference-contract` 调 `RoutingHttpClient` 对 `INFERENCE_ROUTING_URL` 发送 `make_routing_command("reconcile", {"registry_id": ..., "control_id": ...}, request_id=...)`（不确定时改查 `status`，勿换新 UUID 重发）。
3. 回执为 `committed` + `phase=completed` 且 `runtime` 读数 `continuity=ready` 后才恢复接流。

### 离线视频恢复 operator

`yoao-video-restore`（需 `infra/docker/pg-inference-grants.sql -v grant_video_restore=1` 授予 `yoao_video_restore_operator_client` 专用 `video_restore_step`）在备份恢复后原子轮换视频执行权：

```bash
yoao-video-restore --database-url-file /secure/restore-dsn --inspect
yoao-video-restore --database-url-file /secure/restore-dsn --command-file /secure/restore-command.json
yoao-video-restore --database-url-file /secure/restore-dsn --status "$RESTORE_ID"
```

退出码 `0` 仍可能为 `pending`，须核对 `controller epoch`/`incarnation` 与完成回执后才恢复普通 claim；操作前须先满足[恢复前提](/ops/deploy/docker-compose#_5-0-恢复前提与执行权)。完整边界见[唯一部署台账](/dev/concepts/module-deployment)。

### 跨宿主机重启离线终止与路由收口

当本机容器模式 GPU 推理插件因宿主机整机重启离线时，GPU 权威提供专用离线终止控制路径（`POST /internal/inference/gpu/v1/installations/{installation_id}/offline-terminate`），按 `termination_kind`（`host_reboot` 或 `legacy_host_reboot_takeover`）在数据库 `yoao_inference_gpu_v1.gpu_authority_step('installation_offline_terminal', ...)` 核验 `owner_node_id`、`host_boot_id` 变化及 `token_expiry_high_water` 围栏，随后在 Redis 账本定向结清目标后端旧代次租约并返回 `unloaded: false` 的离线终止证明。路由层凭已提交的离线终止证明调用 `yoao_inference_routing_v1.reconcile_offline_host_reboot_scopes` 收口旧 `boot_id` 下已消亡的 `uncertain` / 过期 `reserved` / SAM3 `tracker` 作用域（零业务重放，未关闭的非 tracker 活跃作用域继续 fail-closed），再由原位重建的新代次容器完成路由替换授权与激活。
