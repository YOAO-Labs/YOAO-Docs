---
title: 工作台统一 WebGPU 渲染架构
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-21
---

# 工作台统一 WebGPU 渲染架构

工作台图片、视频与 3D 点云共享一套 WebGPU 渲染与计算底座（`apps/web/src/pages/Workbench/engine-gpu/`），采用**双域单活跃设备拓扑**、**3D 零回读共享显存管线**、**版本化帧呈现协议**与**可插拔资产传输层**。相关决策见 [ADR-0219](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0219-dual-domain-webgpu-topology-and-zero-readback-3d.md)（承接 [ADR-0214](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0214-experimental-unified-webgpu-engine.md)）。

## 双域单活跃设备拓扑

WebGPU 规范禁止通过 `postMessage` 跨线程传递 `GPUDevice`、`GPUBuffer` 与 `GPUTexture`。工作台内 `ThreeDWorkbench`、`VideoWorkbench`、`ImageWorkbench` 互斥挂载，但 `ThreeDWorkbench` 内部同时展示 3D 点云与多路 2D 相机画布。为兼顾 3D 多传感器显存共享与 2D/视频渲染线程隔离，系统划分两个互斥运行域：

| 运行域 | 覆盖组件与计算管线 | 线程归属 | `GPUDevice` 持有方式 |
| --- | --- | --- | --- |
| `3d-multimodal` | `PointCloudScene`（`THREE.WebGPURenderer`）、`GpuOctreeCullUnpackPipeline`、`GpuCuboidFitCompute`、`Camera3DProjectionGpuPass`、`SharedCameraThumbnailProjector` | 主线程 | 共享主线程 `session.device`，多传感器零拷贝共用点位缓冲 |
| `2d-media` | 独立图片、无增强视频叠加层与精准寻帧视频（`MediaGpuUnderlay`、`VideoGpuUnderlay`、`WebGpuClaheSurfaceRenderer`、`VectorMaskGpuPass`、`GpuR32UintPicker`） | 渲染 Worker（`workbenchRender.worker.ts`） | Worker 独占设备，经主线程外部域租约（`WorkbenchGpuExternalLease`）协调交接与退役 |

单工作台会话至多持有 1 个活跃 WebGPU 设备，所有生产设备创建收敛至 `engine-gpu/gpuDeviceSessionCore.ts` 单一 `requestDevice()` 入口，由主线程 `engine-gpu/runtime.ts` 统一管理：

- **特性与上限协商**：`GpuDeviceSessionCore` 统一探测并请求 Three.js 与计算核所需特性（`core-features-and-limits` 用于保留 `WebGPUBackend` MSAA、`float32-filterable`、`depth32float-stencil8`、`depth-clip-control`、`timestamp-query`）及适配器上限，随后将共享 `session.device` 注入 `THREE.WebGPURenderer`（`WebGPUBackend.dispose()` 不销毁外部注入的共享设备）。
- **光栅掩码计算收敛**：`rasterMask.worker.ts` 保留 RLE 解码、ROI 位平面组装与 `MaskHistoryPatch` 构建；形态学 WebGPU 计算核通过统一计算调度提交至当前活跃域的共享 `GPUDevice`，不再在掩码 Worker 内独立创建设备。
- **单向交接与退役确认**：切域时主线程先递增会话代次、停止接单并取消在途任务，等待旧域释放资源且显式确认退役（资源账本归零）后，才允许新域申请设备。旧域尚未确认退役时仅提供非 WebGPU 回退，绝不并行创建第二个设备。
- **统一软件适配器拒绝与跨域冷却**：检测到软件适配器（`isFallbackAdapter` / SwiftShader）时在运行时层统一拒绝，避免渲染器与计算核状态分裂。发生设备丢失或未捕获错误后，主线程维护 30 秒跨域冷却期，期间 2D/视频走 `webgl2-media-fallback`，3D 走 `webgl2-fallback`。

```mermaid
flowchart LR
    RT["runtime.ts（主线程域协调与 30s 冷却）"]
    CORE["gpuDeviceSessionCore.ts（唯一 requestDevice 入口）"]
    D3["3d-multimodal（主线程共享设备）"]
    D2["2d-media（workbenchRender.worker.ts）"]
    DEC["videoDecode.worker.ts"]

    RT --> CORE
    RT -->|"注入 session.device"| D3
    RT -->|"WorkbenchGpuExternalLease"| D2
    DEC -->|"MessageChannel 直传 VideoFrame"| D2
```

## 3D 共享显存、零回读细化与 CPU 恢复

3D 点云在共享设备之上消除 `GPU → CPU → GPU` 往返与多份点位拷贝：

- **唯一 `vec4<f32>` 显存持有者**：`SharedPointPositionBuffer`（`engine-gpu/sharedPointPositionBuffer.ts`）以 16 字节对齐的 `vec4<f32>` 布局统一持有位置与颜色 `GPUBuffer`，经 `three/webgpu` 的 `StorageBufferAttribute` 与 `backend.get(attr).buffer` 直接绑定到渲染层、`GpuCuboidFitCompute` 与 `Camera3DProjectionGpuPass`。显存账本按资源身份（`resourceId`）去重计账，不重复计算共享缓冲。
- **常规八叉树细化零回读**：常规八叉树加载与视口细化由 WGSL 核 `csUnpackOctreeNodeDirect` 直接将量化节点解包写入共享渲染 `GPUBuffer`，常规细化强制 `mapAsync` 回读次数保持 `0`（`normalRefinementReadbackCount = 0`）。工具显式读回、诊断回读与故障恢复分别独立计数。
- **惰性 CPU 物化与索引隔离**：射线拾取、三视图局部网格与区域生长等 CPU 消费者按当前 `(sceneGeneration, pointVersion)` 从保留的压缩节点缓存按需惰性解码。`stages/three-d/pointCloudIdentity.ts` 严格区分 PCD 原始点索引与八叉树节点内索引，防止节点索引冒充原文件点号，并拦截过期版本的异步拟合或细化结果。
- **独立于失效设备的 CPU 恢复**：场景持续保留可验证的 `PointCloudRecoveryDescriptor`（PCD 原件来源或八叉树清单与压缩节点）。设备丢失后不向失效 `GPUBuffer` 回读，直接在 CPU 侧重建场景并保留当前相机视角、选中状态与未提交编辑；恢复完成前禁用依赖点位的写入操作，原件撤权或不可用时明确提示且不展示旧任务数据。

## 2D / 视频渲染 Worker 与版本化帧呈现协议

为减少主线程长任务对独立图片与视频呈现的干扰，`clahePipeline.ts` 与 `tileAtlas.ts` 已去除 DOM 强依赖，目标画布拓宽为 `HTMLCanvasElement | OffscreenCanvas`，底图与瓦片输入统一为可传输对象 `ImageBitmap | OffscreenCanvas | VideoFrame`。

### 帧呈现版本协议

`engine-gpu/framePresentationProtocol.ts` 定义了主线程与渲染端之间的版本契约：

- **目标五元组**：每次呈现目标由 `(sourceIdentity, generation, frameIndex, overlayRevision, viewportRevision)` 唯一标识。切源、寻帧、播停切换、切域、设备重建或设备丢失均推进 `generation`，即使帧号相同也不复用旧确认。
- **显式可编辑状态机**：主线程维护 `waiting`、`confirmed`、`resident-invalidated` 与 `failed` 四种状态。渲染端提交前再次核对版本，完成后回传完整五元组与 `residentToken`；过期确认会被丢弃，等待或驻留失效期间禁止按旧底图编辑新帧。
- **同步点击保底**：主线程按已确认版本维护只读 `ConfirmedPickSummary`，保证 `pickImmediateAtClient` 在点击按下时同步命中，且不跨版本复用拾取缓存。

### 解码直连通道、播放路径与画布重建

- **直连 `MessageChannel` 与有界背压**：`videoDecode.worker.ts` 经专用 `MessagePort` 将精确寻帧产出的 `VideoFrame` 直接转移给 `workbenchRender.worker.ts`，无需主线程中转。每个呈现目标至多保留 1 个提交中帧与 1 个最新待提交帧；`VideoFrame` 在转移前保持打开，仅在转移前被丢弃或 `postMessage` 转移失败时由发送方显式关闭；转移成功后发送方句柄自动失效，由接收方在建立驻留副本或丢弃过期帧后确定性关闭。
- **视频播放双路径**：未开启 Gamma/CLAHE 的连续播放保留原生 `<video>` 底图，Worker 仅绘制透明矢量与掩码叠加层（`overlayOnly: true`）。开启 Gamma/CLAHE 的连续播放继续使用主线程 `HTMLVideoElement` 路径，不引入逐帧 `createImageBitmap` 拷贝。
- **确定性 `canvasKey` 画布重建**：浏览器规定同一 `<canvas>` 调用 `transferControlToOffscreen()` 后不能再在主线程获取 WebGL2 上下文。当 Worker 异常退出、设备丢失或切回 `webgl2-media-fallback` 时，`MediaGpuUnderlay` 与 `VideoGpuUnderlay` 递增 `canvasKey` 挂载全新的 `<canvas>` 元素并释放旧上下文。

## 多相机 GPU 投影与视频硬件拾取

- **多相机 GPU 投影（`Camera3DProjectionGpuPass`）**：在 `3d-multimodal` 域直接绑定 `SharedPointPositionBuffer`，在单次渲染 Pass 中完成 `K · R_rect · E` 针孔投影、`NEAR_PLANE_Z = 0.1` 近平面裁剪、视口剔除与深度着色，解除原有 10,000 点 CPU 投影上限。Uniform 结构已预留镜头畸变模型与系数槽位（当前标定契约仅含外参、内参与可选矫正矩阵）。拖拽 3D 框时直接订阅 `liveDraftPsrStore` 更新框体 Uniform，避免触发 React 重渲染。
- **多路缩略图单离屏复用**：停靠与浮动相机预览由 `SharedCameraThumbnailProjector` 复用单一离屏渲染目标分批投影，避免为 6–12 路缩略图创建独立 Swapchain；无 WebGPU 时主画布与缩略图均保留 2D 回退路径。
- **视频 `GpuR32UintPicker` 闭环**：`VideoVectorScenePackInput` 接收 `startingPickId`（由 `packedMasks.nextPickId` 传入）以消除矢量与位打包掩码的拾取 ID 冲突，同时为可拾取的 `ghost` 与 `carryOverGhosts` 分配确定 `pickId`。`VideoGpuUnderlay` 接入 `GpuR32UintPicker` 与 `inFlight` 提交围栏：连续播放态执行 `0` 次整图 `prepareHover` 读回，仅暂停且视口稳定 100 ms 后预热悬停拾取图；播放中点击走同步几何快路径，已排除在 GPU 之外的选中对象与 AI 候选保持精确优先命中。

## 可插拔资产传输层与跨源隔离探测

- **按读取类型校验的传输抽象（`apps/web/src/api/assetTransport.ts`）**：统一图片原件、瓦片调度、视频精准帧与点云缓存的读取校验边界，隔离四类契约：

| 读取契约 | 成功状态与完整性校验 |
| --- | --- |
| `full-original` | `200`，核对原件归属、`content_id`、SHA-256、字节长度与体积上限 |
| `conditional-read` | `304` 仅允许复用当前授权下身份、摘要与大小均匹配的已验证缓存；`200` 重验正文 |
| `lod-manifest` | `200` JSON，校验清单结构、`source_content_id`、`source_sha256` 与受控分块地址 |
| `byte-range` | `206`，核对 `Content-Range` 起止、总长与实际字节数，禁止用局部字节校验整文件摘要 |

- **非安全上下文与授权撤权**：在无 `crypto.subtle.digest` 的非安全 HTTP 上下文中，`assetTransport.ts` 自动回退内置 FIPS 180-4 SHA-256 实现以维持完整性核验。未声明且未通过来源校验的桌面能力默认拒绝 `yoao-asset:` 协议，且禁止向自定义协议转发 Web 会话凭据。撤权、切账号或根句柄修订变更时通过单调递增 `authorizationGeneration` 同步作废内存缓存、OPFS 命中与在途请求。
- **跨源隔离能力探测（`apps/web/src/api/crossOriginIsolation.ts`）**：`probeCrossOriginIsolation()` 检测 `crossOriginIsolated`、`SharedArrayBuffer` 与 `Atomics`。无 `COOP/COEP` 响应头的标准 Web 部署默认采用每帧合并消息与 `Transferable` 传输视口；仅在具备跨源隔离条件时开放无锁共享内存视口快照。

## 相关文档

- [图片工作台栅格资源协调](./raster-resource-coordination)
- [视频标注工作台](./video-annotation-workbench)
- [工作台 Shell 架构](./workbench-shell)
- [工作台统一 WebGPU 渲染与回退排查](../troubleshooting/webgpu-unified-rendering)
- [视频工作台性能回归与统一 WebGPU 验证](../how-to/video-workbench-performance-regression#3-统一-webgpu-视觉基线与跨媒体基准)
