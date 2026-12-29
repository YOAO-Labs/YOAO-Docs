---
title: Runbook：GPU 显存仲裁验收
audience: [ops, developer]
type: how-to
status: active
last_reviewed: 2026-10-20
---

# Runbook：GPU 显存仲裁验收

在**隔离非生产 GPU 节点**验证跨 Backend 显存仲裁（触发真实模型加载 / drain / unload，勿在生产节点执行）。须保留三组证据：**单机单卡**（co-residency / eviction / capacity-rejection）、**单机多卡**（真实 HTTP 重叠 ≥500ms 且互不污染）、**跨宿主同号卡**（两台主机各 1 份 `cross-host` 报告，经 PG 时钟证明重叠）。

## 前置条件与 Backend 部署资格

- 独立维护窗口；PG schema 与 head 一致、Redis 账本 ready、`celery-worker-gpu-control` 独立健康且 collector 角色隔离通过（无 `gpu_collector_isolation_unavailable`）；lifecycle signer 已配；`nvidia-smi` 可用；每个 Backend `/health.gpu_info` 报告 `GPU_PHYSICAL_DEVICE_TOKEN`（MIG 不适用本卡级 runner）。
- 在仓库外建私有证据目录：`install -d -m 700 /tmp/aap-gpu-acceptance`（禁存私钥 / token / 业务原图 / 签名 URL）。
- **先逐个完成目标镜像的 `scripts/validate_managed_lifecycle.py` 验收**（须配 `VALIDATION_{GIT_COMMIT,IMAGE_ID,GPU_UUID,MODEL_APPROVAL_REF,FIXTURE_APPROVAL_REF}`，执行前设 `set -o pipefail`）：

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

## 编写 Manifest、执行与故障注入

Manifest 为严格 JSON（`scenario` 取 `single-card-co-residency | single-card-eviction | single-card-capacity-rejection | dual-card | cross-host`，`operation` 取 `predict | predict_interactive | warmup | reload`；`single-card-capacity-rejection` 仅 1 个 requester 且须声明 `"expected_error_code": "gpu_capacity_unavailable"`）：

```json
{
  "schema_version": 1,
  "cohort_id": "gpu-acceptance-20260716",
  "node_id": "gpu-node-a",
  "scenario": "single-card-co-residency",
  "resources": [{ "resource_id": "gpu-node-a/GPU-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "gpu_uuid": "GPU-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }],
  "actions": [
    { "id": "warmup-a", "role": "requester", "backend_id": "11111111-1111-4111-8111-111111111111", "resource_id": "gpu-node-a/GPU-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "operation": "warmup", "body": {}, "timeout_seconds": 600 },
    { "id": "warmup-b", "role": "peer", "backend_id": "22222222-2222-4222-8222-222222222222", "resource_id": "gpu-node-a/GPU-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "operation": "warmup", "body": {}, "timeout_seconds": 600 }
  ]
}
```

```bash
cd apps/api && export PYTHONPATH=../_shared/protocol_v2/src:.

# 1. 只读预检 → 真实验收 → 离线重算验证（退出码：0 通过 / 1 失败 / 2 前置阻断）
uv run python scripts/validate_gpu_arbitration.py preflight \
  --manifest /tmp/aap-gpu-acceptance/node-a.json --output /tmp/aap-gpu-acceptance/node-a-preflight.json
uv run python scripts/validate_gpu_arbitration.py run \
  --manifest /tmp/aap-gpu-acceptance/node-a.json --run-id gpu-node-a-01 --confirm-run-id gpu-node-a-01 \
  --output /tmp/aap-gpu-acceptance/node-a-run.json
uv run python scripts/validate_gpu_arbitration.py verify \
  --scenario single-card-co-residency /tmp/aap-gpu-acceptance/node-a-run.json \
  --output /tmp/aap-gpu-acceptance/single-card-verify.json

# 双卡 / 跨宿主（跨宿主恰传两份同 cohort_id 报告）
uv run python scripts/validate_gpu_arbitration.py verify --scenario dual-card /tmp/aap-gpu-acceptance/dual-card-run.json
uv run python scripts/validate_gpu_arbitration.py verify --scenario cross-host \
  /tmp/aap-gpu-acceptance/node-a-cross-host.json /tmp/aap-gpu-acceptance/node-b-cross-host.json

# 2. 故障注入（每次新 run-id，仅命中单目标；不替代无故障主报告）
uv run python scripts/validate_gpu_arbitration.py run --manifest /tmp/aap-gpu-acceptance/node-a.json \
  --run-id response-lost-01 --confirm-run-id response-lost-01 \
  --fault response-lost-after-http --fault-target warmup-a --output /tmp/aap-gpu-acceptance/response-lost.json
uv run python scripts/validate_gpu_arbitration.py run --manifest /tmp/aap-gpu-acceptance/node-a.json \
  --run-id cancel-01 --confirm-run-id cancel-01 \
  --fault cancel-after-grant --fault-target warmup-a --output /tmp/aap-gpu-acceptance/cancel.json
uv run python scripts/validate_gpu_arbitration.py run --manifest /tmp/aap-gpu-acceptance/node-a.json \
  --run-id health-timeout-01 --confirm-run-id health-timeout-01 \
  --fault health-timeout --fault-target 11111111-1111-4111-8111-111111111111 \
  --output /tmp/aap-gpu-acceptance/health-timeout.json
```

## 关键阈值、分支约束与收尾

- **固定阈值**：稳定显存窗口 5 样本 × 0.5s 最大波动 ≤64 MiB；多卡 / 跨宿主并行重叠 ≥500ms（跨宿主扣除 PG 时钟 RTT）；90% 显存回收仅适用隔离 full-unload。
- **deadline 与驱逐冻结**：`enforce` 下 `ml_predict_timeout` 必须 ≤150s（超限报 `gpu_config_invalid`），admission 将卡级 `reconcile_deadline_ms` 原子续至 hard deadline 后（≤5 分钟）。`draining → unloading` 原子冻结 `eviction_branch=unload` 并移除自动过期，仅同 owner / generation 可完成 `unloading → unloaded`。
- **跨宿主机重启离线终止证明与定向结清**：仅允许在宿主机内核 `host_boot_id` 变化（`termination_kind = "host_reboot"`）或经 `super_admin` 预检签发的存量一次性接管（`legacy_host_reboot_takeover`）下触发离线终止。仲裁器须核验单调时间已越过旧代次 `token_expiry_high_water` 与租约 `hard_deadline_ms`，严禁伪造 `unloaded = True`；定向 Lua 结清仅释放目标 `backend_registry_id` 旧 `source_generation` 的残留租约（含 `reservation_lease_id`）并将该后端推进至 `unloaded`，不得影响同卡其他活跃后端，且兼容 Redis 清空冷启动重建。
- **收尾**：核对 `runtime_ephemera_clean=true`、无残留 lease / ticket / queue / transition，归档后 `rm -rf /tmp/aap-gpu-acceptance`。任何 `blocked`/Unknown/物理身份不符均禁止提升至 `enforce`。

相关：[生产部署](/ops/deploy/docker-compose) · [ML Backend 不可用](/ops/runbooks/ml-backend-down) · [Inference Protocol v2](/plugins/protocols/inference-v2) · [ADR-0049](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0049-cross-backend-gpu-memory-arbitration.md)
