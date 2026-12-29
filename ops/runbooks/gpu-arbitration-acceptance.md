---
title: Runbook：GPU 显存仲裁验收
audience: [ops, developer]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# Runbook：GPU 显存仲裁验收

在**隔离非生产 GPU 节点**验证跨 Backend 显存仲裁（触发真实模型加载 / drain / unload，勿在生产节点执行）。须保留三组证据：**单机单卡**（co-residency / eviction / capacity-rejection）、**单机多卡**（真实 HTTP 重叠 ≥500ms 且互不污染）、**跨宿主同号卡**（两台主机各 1 份 `cross-host` 报告，经 PG 时钟证明重叠）。

## 前置条件与 Backend 部署资格

- 独立维护窗口；PG schema 与 head 一致、Redis 账本 ready、`celery-worker-gpu-control` 独立健康且 collector 角色隔离通过（无 `gpu_collector_isolation_unavailable`）；lifecycle signer 已配；`nvidia-smi` 可用；每个 Backend `/health.gpu_info` 报告 `GPU_PHYSICAL_DEVICE_TOKEN`（MIG 不适用本卡级验收）。
- 在仓库外建私有证据目录：`install -d -m 700 /tmp/aap-gpu-acceptance`（禁存私钥 / token / 业务原图 / 签名 URL）。
- **逐个核验目标推理插件的生命周期与显存回收面**（须记录 git commit、镜像摘要、物理 GPU UUID 与权重摘要；注：早期仓库内独立脚本 `scripts/validate_managed_lifecycle.py` 与 `apps/api/scripts/validate_gpu_arbitration.py` 已随仓库脚本清理退役，下表与门禁阈值仍为开启 `*_MANAGED_LIFECYCLE_VERIFIED=1` 与升级至 `enforce` 的规范验收标准）：

| Backend | 必须验证的驻留面 | 模型审批变量 |
| --- | --- | --- |
| YOLO | detect/segment/pose/OBB 多池 + tracker + 整池清理（受控 `trained:<id>` 另需 `VALIDATION_CONTROLLED_MODEL_{WEIGHTS,FIXTURE,IMAGE}`，见[分割验收](/dev/how-to/validate-segmentation-online-learning#受控分割模型生命周期)） | `VALIDATION_WEIGHT_SHA256_JSON` |
| Grounded-SAM2 | image + video 双池 + embedding cache | `VALIDATION_WEIGHT_SHA256_JSON` |
| RapidOCR | 3 composite engine / 9 条 ORT session | `VALIDATION_WEIGHT_SHA256_JSON` |
| SAM3 | image / multiplex / PVS 三池（BF16 CUDA） | `VALIDATION_SAM3_SHA256`、`VALIDATION_MULTIPLEX_SHA256` |
| ONNXTools | pipeline / detector / va 三句柄 / 4 条 ORT session | `VALIDATION_DET_SHA256`、`VALIDATION_VA_SHA256`、代表图 |

验证通过门禁（两轮 5 样本波动 ≤64 MiB、工作集回收 ≥90%），复核后才可将对应 `*_MANAGED_LIFECYCLE_VERIFIED` 置为字面量 `1` 并重建容器：

```bash
jq -e '
  .schema_version == "1" and .passed == true and .blockers == [] and
  .runtime_ephemera_clean == true and (.cycles | length) == 2 and
  .final_residency.state == "unloaded" and .final_residency.gpu_loaded == false
' /tmp/aap-gpu-acceptance/<backend>-managed-lifecycle.json
```

## 验收场景矩阵与故障注入覆盖

验收须覆盖以下五类核心场景与三类故障注入分支（可结合实机 API/SDK 调用、`/api/v1/admin/ml-integrations/gpu-resources` 与 `apps/training-executor/tests/test_gpu_training_handoff.py` 等定向用例留存结构化证据）：

- **场景矩阵**：`single-card-co-residency`（同卡共存）、`single-card-eviction`（同卡驱逐卸载）、`single-card-capacity-rejection`（超容量明确返 `gpu_capacity_unavailable`）、`dual-card`（单机双卡真实 HTTP 重叠 ≥500ms 且互不污染）、`cross-host`（跨宿主同号卡经 PG 时钟证明重叠）。
- **故障注入分支**：HTTP 发出后响应丢失（`response-lost-after-http`）、获准后取消（`cancel-after-grant`）与健康探测超时（`health-timeout`），确认租约、排空与回收最终收敛且 `runtime_ephemera_clean=true`。

## 关键阈值、分支约束与收尾

- **固定阈值**：稳定显存窗口 5 样本 × 0.5s 最大波动 ≤64 MiB；多卡 / 跨宿主并行重叠 ≥500ms（跨宿主扣除 PG 时钟 RTT）；90% 显存回收仅适用隔离 full-unload。
- **deadline 与驱逐冻结**：`enforce` 下 `ml_predict_timeout` 必须 ≤150s（超限报 `gpu_config_invalid`），admission 将卡级 `reconcile_deadline_ms` 原子续至 hard deadline 后（≤5 分钟）。`draining → unloading` 原子冻结 `eviction_branch=unload` 并移除自动过期，仅同 owner / generation 可完成 `unloading → unloaded`。
- **冷态并发准入与安全账本重置**：多路并发请求同时命中 `UNLOADED` 后端时，后继请求须释放卡队列票据并在准入超时预算内等待领跑请求完成加载后转入 `RESIDENT` 准入（不直接误报 `503 gpu_arbiter_not_ready`）；调用 `POST /api/v1/admin/ml-integrations/gpu-arbiter/resources/reset-ledger` 仅由已认证推理服务在其 GPU Redis 中执行，存在活跃租约或并发修复时拒绝重置。
- **单卡训练交接与条件推理恢复**：同一物理 GPU 切入受控训练作业时强制排空并交接推理驻留；受管训练器退出后通过 `verify_training_exit_proof` 核验退出证明，再按条件恢复推理服务。
- **跨宿主机重启离线终止证明与定向结清**：仅允许在宿主机内核 `host_boot_id` 变化（`termination_kind = "host_reboot"`）或经 `super_admin` 预检签发的存量一次性接管（`legacy_host_reboot_takeover`）下触发离线终止。仲裁器须核验单调时间已越过旧代次 `token_expiry_high_water` 与租约 `hard_deadline_ms`，严禁伪造 `unloaded = True`；定向 Lua 结清仅释放目标 `backend_registry_id` 旧 `source_generation` 的残留租约（含 `reservation_lease_id`）并将该后端推进至 `unloaded`，不得影响同卡其他活跃后端，且兼容 Redis 清空冷启动重建。
- **收尾**：核对 `runtime_ephemera_clean=true`、无残留 lease / ticket / queue / transition，归档后 `rm -rf /tmp/aap-gpu-acceptance`。任何 `blocked`/Unknown/物理身份不符均禁止提升至 `enforce`。

相关：[生产部署](/ops/deploy/docker-compose) · [ML Backend 不可用](/ops/runbooks/ml-backend-down) · [Inference Protocol v2](/plugins/protocols/inference-v2) · [ADR-0049](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0049-cross-backend-gpu-memory-arbitration.md)
