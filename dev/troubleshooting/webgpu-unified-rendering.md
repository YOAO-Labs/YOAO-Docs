---
title: 工作台统一 WebGPU 渲染与回退排查
audience: [dev, ops]
type: troubleshooting
status: stable
last_reviewed: 2026-12-21
---

# 工作台统一 WebGPU 渲染与回退排查

本页覆盖工作台统一 WebGPU 渲染架构（[ADR-0219](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0219-dual-domain-webgpu-topology-and-zero-readback-3d.md)）在浏览器硬件适配、跨域冷却回退、离屏画布恢复与局域网非 HTTPS 场景下的常见问题。光栅掩码形态学独立指标与历史回滚开关见[Raster Mask WebGPU 故障排查](./raster-mask-webgpu)。

## 速查表

| 症状 | 常见原因 | 快速处置 |
| --- | --- | --- |
| 状态栏显示 `WebGL2 fallback` 或媒体落回 `webgl2-media-fallback` | 浏览器无硬件适配器、命中软件适配器（SwiftShader）或处于 30 秒跨域冷却期 | 核对浏览器硬件加速、安全上下文与诊断状态；等待冷却期满或排查驱动错误 |
| 切回 WebGL2 后画布空白或 `getContext("webgl2")` 返回 `null` | 对已调用 `transferControlToOffscreen()` 的 `<canvas>` 复用了旧 DOM 节点 | 确认 `MediaGpuUnderlay` / `VideoGpuUnderlay` 递增 `canvasKey` 重建干净画布 |
| Linux Chrome 播放 1080p/4K 增强视频（开启 Gamma/CLAHE）帧耗时偏高 | `hardwareVideoDecodeAdvertised: false`，CPU I420 帧上传成为瓶颈 | 非必要时关闭 Gamma/CLAHE 走原生 `<video>` 透明叠加层，不将软解误判为着色器回归 |
| 局域网 `http://<IP>` 打开工作台未启用 WebGPU，但资产仍可正常加载 | 非安全上下文缺失 `navigator.gpu` 与 `crypto.subtle` | 属预期降级：渲染走 WebGL2 回退，原件校验自动走内置 FIPS 180-4 SHA-256；需 WebGPU 时启用 HTTPS |

## 1. 软件适配器拒绝（`isFallbackAdapter` / SwiftShader）

### 症状

浏览器表面支持 `navigator.gpu`，但工作台拒绝启用 WebGPU 并回退至 `webgl2-media-fallback`（2D/视频）或 `webgl2-fallback`（3D 点云）。

### 根因

`GpuDeviceSessionCore` 在 `requestAdapter()` 后统一检查 `adapter.info.isFallbackAdapter` 与 SwiftShader / 软件渲染特征。拒绝软件适配器是刻意策略：避免 3D 渲染与计算核各自走不同后端造成状态分裂，也防止在软件光栅化上消耗大量 CPU。

### 排查与验证

- WebGPU 运行在**用户浏览器**，与服务端是否配备 NVIDIA GPU 无关。
- 开发或 E2E 模式下检查 `window.__workbenchGpuDiagnostics` 中的 `adapterInfo` 与 `rejectedSoftwareAdapter` 字段。
- Linux 桌面 Chrome 实机验证须确认启用了系统显卡驱动与 Vulkan WebGPU，禁止在正式基准中将软件适配器结果当作硬件通过。

## 2. 30 秒跨域冷却与回退

### 症状

工作台运行中出现短暂提示或后端由 `webgpu` 切至 `webgl2-media-fallback` / `webgl2-fallback`，30 秒内切换任务或画布仍停留在回退路径。

### 根因

主线程 `engine-gpu/runtime.ts` 维护全局 30 秒跨域熔断冷却（`DEFAULT_COOLDOWN_MS = 30_000`）。当发生 `device.lost`、未捕获 GPU 错误或旧域未完成退役确认时：

- 运行时立即作废旧会话代次，拒绝并行创建第二个 `GPUDevice`。
- 冷却期内所有域（`3d-multimodal` 与 `2d-media`）统一回退至 WebGL2 / 原生视频路径，防止在异常驱动上高频重建设备。
- 3D 点云在设备丢失后不向失效 `GPUBuffer` 回读，而是根据保留的 `PointCloudRecoveryDescriptor` 在 CPU 侧重建场景，保留当前相机视角、选中态与未提交编辑；恢复完成前依赖点位的写入操作会被暂时禁用。

### 排查与验证

- 确认旧域释放后资源账本归零（`window.__workbenchGpuDiagnostics` / `window.__rasterResourceDiagnostics` 中已退役会话占用为 `0 B`）。
- 冷却期满后再次触发合格前台渲染会自动重新尝试获取硬件设备；若持续反复触发设备丢失，可在工作台设置临时关闭「统一 WebGPU 媒体与渲染引擎」（或使用 URL 参数 `?unifiedGpu=0`）并附上脱敏诊断提交反馈。

## 3. `transferControlToOffscreen` 离屏画布恢复

### 症状

2D 图片或视频在独立渲染 Worker（`workbenchRender.worker.ts`）异常退出或设备丢失回退至 `webgl2-media-fallback` 时，若复用同一个 `<canvas>` 元素，会出现主线程无法获取 WebGL2 上下文或画面冻结。

### 根因

HTML 规范规定，`<canvas>` 一旦调用 `transferControlToOffscreen()` 交出控制权给 Worker，便永久绑定到对应 `OffscreenCanvas`，主线程无法在同一节点上再调用 `getContext("webgl2")`。

### 处理机制

`MediaGpuUnderlay` 与 `VideoGpuUnderlay` 在以下任一事件发生时递增 `canvasKey`，强制 React 卸载旧 `<canvas>` 并挂载全新节点：

- 渲染 Worker 报错或意外终止；
- 运行时进入冷却并回退至 `webgl2-media-fallback`；
- 域交接或设备重建导致离屏绑定失效。

修改画布组件时不得绕过 `canvasKey` 或跨回退状态缓存 `<canvas>` 引用。

## 4. Linux Chrome `hardwareVideoDecodeAdvertised: false` 限制

### 症状

在 Linux 桌面 Chrome（即使已通过 Vulkan 启用 RTX 独显 WebGPU）播放开启 Gamma 或 CLAHE 的 1080p/4K 视频时，增强合成围栏延迟仍达到 14–25 ms，难以达到 8 ms / 16 ms 实时预算。

### 根因

Linux Chrome 默认未开放浏览器硬件视频解码（实机探针报告 `hardwareVideoDecodeAdvertised: false`）。开启 Gamma/CLAHE 的连续播放走主线程 `HTMLVideoElement` 路径，85%–90% 耗时消耗在浏览器将 CPU 解码的 I420 视频帧上传至 GPU，而 CLAHE 着色器本身耗时仅亚毫秒至 1 毫秒级。

### 规避与判读

- 不需要画面增强时关闭 Gamma（保持默认）与 CLAHE，连续播放会自动复用浏览器原生 `<video>`，硬件 WebGPU 仅在透明叠加层绘制轨迹与掩码。
- 运行 `gpu:unified-bench --workbench --playback` 采样时，务必记录 `hardwareVideoDecodeAdvertised` 与实际解码路径，不可把 Linux 软件视频解码下的上传延迟误判为 WGSL 着色器回归。

## 5. 非安全局域网 HTTP 环境行为

### 症状

通过非 `localhost` 的明文 `http://<LAN-IP>` 访问工作台时，状态栏显示 `WebGL2 fallback`，浏览器控制台无 `navigator.gpu` 与 `crypto.subtle`。

### 根因与当前行为

浏览器将 WebGPU（`navigator.gpu`）与 Web Crypto API（`crypto.subtle`）限制在安全上下文（`https://` 或 `http://localhost` / `http://127.0.0.1`）：

- **渲染降级**：工作台自动切换至 `webgl2-media-fallback` / `webgl2-fallback`，标注、缩放与画面增强仍可正常使用。
- **完整性校验不中断**：`apps/web/src/api/assetTransport.ts` 检测到缺少 `crypto.subtle.digest` 时，自动切换内置 FIPS 180-4 SHA-256 实现继续校验原件与分块摘要，无需降低安全门槛。
- **跨源隔离**：缺少 `COOP/COEP` 响应头时，`crossOriginIsolation.ts` 自动保持合并消息与 `Transferable` 视口传输，不依赖 `SharedArrayBuffer`。

如需在局域网部署中启用硬件 WebGPU，请为前端入口配置可信 HTTPS 证书。

## 相关文档

- [工作台统一 WebGPU 渲染架构](../concepts/unified-webgpu-rendering)
- [Raster Mask WebGPU 故障排查](./raster-mask-webgpu)
- [视频工作台性能回归与统一 WebGPU 验证](../how-to/video-workbench-performance-regression#3-统一-webgpu-视觉基线与跨媒体基准)
