---
title: Runbook：模型服务不可用
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# Runbook：模型服务不可用

## 症状

- 超级管理员在 **插件市场 → 实例详情** 或 **部署器 / 部署任务**（`/plugins/deployers`）看到推理实例状态异常
- AI 预标注 Job 失败，错误信息包含 `ConnectionError`、`502` 或持续 `503 gpu_arbiter_not_ready`
- 工作台 SAM 工具无响应

> **架构提示（ADR-0221）**：团队版与个人版均已统一通过插件市场（受管容器、独立 `uv` 进程或「连接已有服务」）接入推理服务，主仓不再通过环境变量（`ML_BACKEND_DEFAULT_URL` / `ML_BACKEND_OBSERVE_URLS`）或内嵌 `docker-compose.ml-*.yml` 同步模型服务。

## 快速诊断

```bash
# 1. 查看插件市场 5 项推理就绪检查（连通性 / 资产审批 / GPU 仲裁 / 服务池路由 / 输入桶版本控制）
curl -fsS -H "Authorization: Bearer $ADMIN_TOKEN" \
  http://127.0.0.1:8000/api/v1/admin/ml-integrations/inference-readiness | jq .

# 2. 检查本机或远端推理插件容器 / 独立 uv 进程
docker ps --filter "name=yoao-plugin"
# 独立 uv 进程日志位于部署器状态根：<state-root>/uv-<id>/logs/plugin.log（SSH 目标机为 ~/.local/share/yoao/plugins/instances/<installation_id>/logs/plugin.log）

# 3. 手动 health check（替换为实例实际端口）
curl -fsS http://127.0.0.1:<port>/health || echo "Backend 不可达"
```

## 处理步骤

### 情况 A：受管推理插件已退出（OOM、宿主机重启或异常）

- **插件市场托管实例（推荐）**：在 `/plugins/deployers` 检查部署器心跳与任务状态；若任务处于 `requires_inspection`，按[集中插件部署器运维](../deploy/ml-backend-maintenance#plugin-deployer)核查目标机进程并解锁后，在插件市场实例页执行启动/重启。
- **跨宿主机重启异常恢复**：本机 GPU 推理插件因宿主机重启离线时，系统按内核 `host_boot_id` 变化自动生成离线终止证明并定向结清旧代次 GPU 租约；历史存量实例可在插件市场或 `/api/v1/admin/plugin-deployments/` 经预检后触发一次性 `legacy_host_reboot_takeover` 接管恢复。
- **外部手工维护容器**：在对应运行节点查看容器退出日志并重启（GPU 加载通常需要 30–60 秒）；若反复因 OOM 退出，检查显存（`nvidia-smi`）并换用更小变体（如 `SAM_VARIANT=tiny`）。

### 情况 B：实例运行但 health check 失败

```bash
# 检查端口与详细健康响应（替换为实际容器名与端口）
docker port <plugin-container>
curl -v http://127.0.0.1:<port>/health
docker logs <plugin-container> --tail 200
```

常见原因：模型权重下载未完成、`YOAO_PLUGIN_TOKEN_FILE` 缺失或权限错误（非回环部署必填）、CUDA 初始化失败。

### 情况 C：远端节点或外部直连服务不可达

1. 在「智能与模型 → 远端节点」（`/remote-nodes`）核对 SSH 节点状态（若主机指纹变化会置为 `fingerprint_mismatch` 并阻断操作，须核实身份后执行重新配对）。
2. 确认推理服务在目标机器正常运行且网络/防火墙允许平台 API 与 Worker 访问。
3. 开发态 API 跑在宿主机，直接从宿主机测试：
   ```bash
   curl -fsS http://<backend-host>:<port>/health
   ```
   生产叠加 Compose 时，从 API 容器测试：
   ```bash
   docker compose --env-file .env.production \
     -f docker-compose.yml -f docker-compose.prod.yml exec api \
     curl -fsS http://<backend-host>:<port>/health
   ```
4. 参考 [容器网络排查](/dev/troubleshooting/container-networking) 与[受限 SSH 通道排障](../deploy/ml-backend-maintenance#restricted-channel)。

### 情况 D：协议版本不兼容

```bash
curl http://localhost:8001/health
# 检查返回的 protocol_version 字段是否与平台要求一致
```

对照 [Inference Protocol v2](/plugins/protocols/inference-v2) 检查 Backend 实现。

### 情况 E：GPU 资源配置或影子决策异常

1. 在模型市场「注册管理」查看 backend 的 `gpu_resource_id`、显存预算和配置诊断。
2. 确认 `gpu_resource_id` 精确匹配 `GPU_ARBITER_RESOURCES_JSON` 的 key；不同主机的
   `index:0` 必须使用不同 resource domain。
3. 只信任 `connected` 且 3 分钟内的 health。`compute=cpu` 不等于显存已空；
   还要检查 `residency.gpu_loaded`、builder 与 borrower。
4. 设置 `GPU_ARBITER_MODE=observe` 时，检索
   `gpu_arbiter_shadow_decision`。`would-reject` 只是非权威预演，不会阻断当前请求；
   若业务已失败，仍需继续排查 backend OOM、网络或权重加载错误。
5. 先调用 `GET /api/v1/admin/ml-integrations/inference-readiness` 或在插件市场实例详情查看 5 项推理就绪检查，快速定位容器连通性、权重资产审批、显存自动调度（`observe` 仅监控不签发凭证 vs `enforce` 自动调度）、服务池路由与临时推理存储桶版本控制阻塞项。
6. 检查 `/api/v1/admin/ml-integrations/gpu-resources` 的 `rollout` 与 `runtime`。只有持久
   `state=enforcing`、`effective_mode=enforce` 且 `runtime.ready=true` 时才已就绪。
   并发请求同时命中冷态（`UNLOADED`）GPU 后端时，仲裁器会让后继请求释放卡队列票据并在准入超时预算内等待领跑请求加载完成；逐帧视频预标对可重试 GPU 503 准入错误自动有界退避重试。
   若旧 Redis 显卡账本滞留阻塞收敛，可由超管调用 `POST /api/v1/admin/ml-integrations/gpu-arbiter/resources/reset-ledger`（由已认证推理服务在其 GPU Redis 中执行；遇到活跃租约或并发修复时会自动拒绝重置，避免误删在途任务记录）并触发 `repair_gpu_arbiter_resources` 自动收敛。
   `gpu_rollout_not_ready` 需先修复其 `blocked_reason`；`gpu_rollout_active_while_disabled`
   表示在持久过渡尚未 demotion 时错误关闭了 release latch，不要清表或清 Redis。

## 维护窗口 / 避免告警

`MLBackendDown` 由 Prometheus `up{job="ml-backends"} == 0` 持续 5m 触发，target 由 http_sd 从 `ml_backends` 表生成，**仅** `state="disconnected"` 的 backend 被排除。换言之 `state="error"`（health 探活失败）仍在 target 列表中，会按设计触发告警。

停机更新模型或更换权重前，先在 **模型市场 → 注册管理** 断开该实例；否则健康检查连续失败五分钟后会触发 `MLBackendDown`。

## 影响范围评估

| 受影响功能         | 影响级别                                    |
| ------------------ | ------------------------------------------- |
| SAM 工具（工作台） | 功能降级，标注员手动框选仍可用              |
| AI 预标注（批量）  | 新 Job 会失败；已完成的 Prediction 不受影响 |
| 已有 Annotation    | 无影响                                      |

## 相关文档

- [AI 预标注流水线](/user-guide/workflows/ai-preannotate-pipeline)
- [失败预测恢复流程](/user-guide/workflows/failed-prediction-recovery)
- [AI 模型集成](/dev/concepts/ai-models)
- [Inference Protocol v2](/plugins/protocols/inference-v2)
- [ML Backend API](/api/guides/ml-backend)
- [Runbook: Celery Worker 卡死](/ops/runbooks/celery-worker-stuck)
