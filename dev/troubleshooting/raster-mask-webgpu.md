---
audience: [dev, ops]
type: troubleshooting
status: experimental
last_reviewed: 2026-12-21
---

# Raster Mask WebGPU 未命中或回退 CPU

大 ROI morphology 回退 CPU 不代表计算失败：只要 CPU Worker 成功，XOR patch、undo/redo 与保存语义完全一致（符合条件的大 ROI 自动走 packed separable CPU，不重建物化 dense alpha）。

## 1. 先确认边界与构建开关

WebGPU 运行在**用户浏览器**，与服务端 NVIDIA GPU 无关。`VITE_EXPERIMENTAL_RASTER_MASK_WEBGPU` 是 Vite **build-time** 开关（默认 `true`，仅在大 ROI morphology 首次请求时惰性探测；仅重启 API/Celery 不会改变已构建前端 bundle，亦不影响 WebCodecs 视频硬解）。生产模式下光栅掩码形态学计算核不再在 `rasterMask.worker.ts` 内独立调用 `requestDevice()`，而是复用当前工作台活跃域的共享 `GPUDevice`（详见[工作台统一 WebGPU 渲染架构](../concepts/unified-webgpu-rendering)与[统一 WebGPU 渲染与回退排查](./webgpu-unified-rendering)）；Worker 继续负责 RLE 解码、ROI 位平面组装与 `MaskHistoryPatch` 构建。

## 2. 诊断状态与熔断规则

| 状态 / reason                | 含义                                                 | 处理                                                       |
| ---------------------------- | ---------------------------------------------------- | ---------------------------------------------------------- |
| `disabled` / `gate-disabled` | bundle 构建期显式关闭 gate                           | 预期走 CPU；需恢复则设 `true` 重建前端                     |
| `initializing`               | adapter / device / pipeline 仍在后台初始化           | 当次走 CPU，不阻塞 UI                                      |
| `adapter-unavailable`        | 浏览器无兼容 adapter                                 | 保留 CPU；检查浏览器/OS/驱动/安全上下文                    |
| `below-pixel-threshold`      | 输入 `< 2048²`                                       | 预期走 dense CPU                                           |
| `unsupported-operation`      | 非 square dilation 或 radius 不在 `1..31`            | 预期走 dense CPU                                           |
| `budget-insufficient`        | 超 `cpuBudgetBytes` 或 `gpuBudgetBytes` 硬上限       | 区分两套独立预算，不借调另一方                             |
| `device-lost`                | 浏览器报告 device 丢失                               | 复用 packed CPU 并入 cooldown（切 task 不清 circuit）      |
| `gpu-runtime-failed`         | buffer/queue/submit/map/readback/patch 任一阶段失败  | 复用 packed CPU；连续第二次失败本页固定 CPU（`page-fixed`）|

- 失败阶段读 `failureStage` / `webGpuFailureStage`（枚举：`adapter-request`、`device-request`、`shader-compile`、`pipeline-create`、`buffer-create`、`queue-write`、`encode`、`submit`、`map`、`readback-validate`、`patch-build`；严禁转存原始错误或驱动字符串）。
- **熔断周期**：首次失败进 `webGpuCircuitState=cooldown`（30s 到期后仅下一次 eligible 前台请求重试）；连续第二次失败转 `page-fixed`，仅完整 dispose pool/provider 后恢复。
- **CPU/GPU 默认双预算**（`gpuBufferBudgetBytes=0` 不得连带清零 CPU 预算）：

| `navigator.deviceMemory` | CPU compute budget | GPU buffer budget |
| -----------------------: | -----------------: | ----------------: |
|               `<= 2 GiB` |             32 MiB |             0 MiB |
|                 常规档位 |             64 MiB |            64 MiB |
|               `>= 8 GiB` |            128 MiB |           128 MiB |

## 3. 分段诊断与缓存排查

- **成功 GPU 请求预期**：`inputAlphaBytes=0`、`packedSourceBytes>0`、`xorReadbackBytes>0`、`cpuStrategy=not-run`、`prepareStrategy` 为 `packed-cache` 或 `direct-rle`、`xorOutputStrategy=dense-word-scatter`（当前生产不含 atomic sparse records），且 `gpu{Source,Xor,Readback}CapacityBytes>0`。
- **中途回退 CPU（`backend=cpu-fallback`）预期**：`cpuStrategy=packed-separable`、`denseTransientBytes=0`、`packedIntermediateBytes>0`、`fallbackMaterializeMs=null`（证明复用了既有 packed source）。
- **Warm ROI 持续 cache miss**：先看 `workersReplaced`、session 数、`prepareStrategy`（`packed-cache` / `direct-rle` / `dense-cpu`）与 `baseCacheRetainedBytes` / `baseCacheEvictedTiles`，不要盲目抬高全局内存上限。
- **关键耗时字段**：`backendPrepareMs`（含 `directRleScanMs` / `baseCacheFillMs` / `packedAssembleMs` / `dirtyOverlayMs`）、`gpuUploadSubmitMs`、`gpuReadbackMs`、`diffOrPatchMs`（`xorScanMs` / `xorPatchAllocateMs` / `xorPatchScatterMs` / `wordPatchBuildMs`）。

## 4. 研发 A/B 与紧急回滚

```bash
pnpm --filter web mask:webgpu-operation-bench
pnpm --filter web mask:packed-cpu-bench
pnpm --filter web mask:webgpu-separable-bench   # 仅复核可分离候选 no-go，不改 Worker route
```

A/B 须同时核对 XOR patch checksum、save checksum、Long Task、内存 plateau 与 dispose 归零（切勿将强制 Vulkan 写入生产 Chrome/Docker/默认 Playwright）。

**紧急回滚**：设 `VITE_EXPERIMENTAL_RASTER_MASK_WEBGPU=false` 重建前端（无需回滚 API/DB）。回滚构建即使浏览器有可用 GPU 也须满足 `webGpuGateEnabled=false`、`webGpuState=disabled`、`initAttempts=0`、`gpuOwnerWorkers=0`、`gpuAllocatedBytes=0`（`baseCacheRetainedBytes` 与 `sourceScratchCapacityBytes` 服务 packed CPU，受 CPU 预算约束，允许非零并在 dispose 后归零）。

浏览器内存仅保留最近 20 条脱敏 compute event 随 Bug 报告上报（切任务或 dispose 清空）。

## 相关

- [工作台统一 WebGPU 渲染架构](../concepts/unified-webgpu-rendering) · [统一 WebGPU 渲染与回退排查](./webgpu-unified-rendering) · [标注模块](../concepts/annotation-module) · [环境变量](../reference/env-vars) · [ADR-0056](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0056-raster-mask-persistent-client-compute-session.md) · [ADR-0061](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0061-raster-mask-packed-cpu-fallback-and-webgpu-circuit.md) · [ADR-0219](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0219-dual-domain-webgpu-topology-and-zero-readback-3d.md)
