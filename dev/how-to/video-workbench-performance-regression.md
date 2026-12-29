---
title: 视频工作台性能回归
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-21
---

# How-to：视频工作台性能回归

视频工作台提供固定 bench 矩阵、WebCodecs 精确帧基准与 Bug 报告自动诊断（产物写入 `test-results/video-bench/<run-id>/`，不提交大视频或 trace）。

## 1. 常规矩阵基准

```bash
pnpm --filter web video:bench -- --dry-run
pnpm --filter web video:bench -- --base-url http://localhost:3000 --out /tmp/video-bench
```

矩阵定义在 `apps/web/scripts/video-bench/fixtures.json`：720p/3min、1080p/5min、4K/30s × 10/100/500 tracks，覆盖打开、时间轴 scrub、拖拽轨迹、J/K/L 播放与 hover preview。

## 2. WebCodecs 精确帧基准

```bash
pnpm --filter web video:bench -- --scenario precise-frame --dry-run

VIDEO_BENCH_CHROMIUM_CHANNEL=chrome \
pnpm --filter web video:bench -- \
  --scenario precise-frame --seed --headed --strict \
  --base-url http://127.0.0.1:3001
```

- **`--seed` 隔离造数**：连接 `annotation_e2e`（API 8010 / Web 3001，`PLAYWRIGHT_E2E_DATABASE_URL` 与 `DATABASE_URL` 指向同库），自动建 1080p/30、1080p/60、4K/30 三个 61s H.264 任务，内存持有 `storageState`，结束由独立 owner 清理（遇外部 URL 参数时拒绝混测，禁与全局 E2E cleanup 并行；若清理报 `e2e_seed_video_cleanup_busy` 见 [issue #152](https://github.com/YOAO-Labs/YOAO/issues/152)，保留证据核对消费者后处置）。
- **手工 URL 入口**：传入 `VIDEO_BENCH_STORAGE_STATE` 与 `VIDEO_BENCH_TASK_{1080P_30,1080P_60,4K_30}_URL`（每任务至少 2 个 GOP，核对 manifest 与 samples 后派生 same-GOP / cross-GOP 目标）。
- **硬解资格与 `--strict`**：固定 GPU runner 用系统 Chrome（`VIDEO_BENCH_CHROMIUM_CHANNEL=chrome`）与真实桌面 `DISPLAY`/`XAUTHORITY`（有头模式自动传 `--disable-gpu-vsync` 防无屏 X11 掉到 1 Hz）。Apple Silicon macOS strict 通过 CDP Media 域校验 `WebCodecs::VideoDecoder` 已初始化且同时报告 `kVideoDecoderName=VideoToolboxVideoDecoder` + `kIsPlatformVideoDecoder=true`（fail closed）。`--strict` 下 `inconclusive` 或触发 Worker 门返回非零退出码；`VIDEO_BENCH_ALLOW_SOFTWARE_DECODE=1` 仅非 strict 诊断有效。

### 判读门禁（`manifest.json` / `summary.md`）

字节预算三档（bitmap / chunk）：轻量 96/32 MiB、标准 256/96 MiB、激进 512/192 MiB。

- **请求与播放**：flag off 与连续播放 precise 请求数必须为 0（播放前先等暂停态预取静默）；连续播放除 rAF 外还须媒体 `currentTime` 持续推进且 `ended=false`。
- **GOP 与主线程**：同 GOP 逐帧 `encodedChunksSubmitted` 仅增量增长，跨 GOP 触发 `sessionResets`；`buildGopPlan` 归因 `>= 50ms` Long Task 必须为 0、同步阻塞 p95 `<= 16ms`。
- **内存与三态决策**：操作结束 `liveVideoFrames == 0`、活动 decoder `<= 1`、字节账本不持续增长。三组样本、Long Task、资源计数与连续播放全完成才出 `triggered`/`not-triggered`，否则 `inconclusive`。

<span id="3-统一-webgpu-与跨媒体播放基准" aria-hidden="true"></span>

## 3. 统一 WebGPU 视觉基线与跨媒体基准

### 离屏黄金帧视觉 Oracle（`gpu:visual-oracle`）

修改 WGSL 着色器、矢量/掩码打包、CLAHE 增强或 3D 相机投影时，先运行 `apps/web/scripts/visual-oracle-unified-webgpu.mjs` 校验跨后端像素一致性：

```bash
# 常规回归：按固定种子跑 6 组极端场景并核对黄金帧 SHA-256（热态回归目标 < 15 s）
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm --dir apps/web gpu:visual-oracle

# 故障注入自检：确认回归拦截生效并在 apps/web/.visual-oracle-out 输出差异热力图 PNG
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm --dir apps/web gpu:visual-oracle -- --fault-inject hole
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm --dir apps/web gpu:visual-oracle -- --fault-inject dash
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm --dir apps/web gpu:visual-oracle -- --fault-inject mask-bit
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm --dir apps/web gpu:visual-oracle -- --fault-inject clip-3d

# 仅在逐场景审阅视觉变更后显式生成/刷新黄金帧候选清单（不可与 --fault-inject 同时使用）
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm --dir apps/web gpu:visual-oracle -- --write-golden
```

- **6 组确定性场景**：带孔偶奇多边形与自交折线、1 px 虚线与旋转框、重叠半透明 32-bit 位打包掩码、4K CLAHE 混合矢量叠加、3D 多相机投影框与深度着色点云（`Camera3DProjectionGpuPass` 独立比对 CPU 几何参照与近平面裁剪）、3D 主视口与正交三视图切面。
- **判读与产物**：脚本分报冷启动（`coldStartMs`）、着色器编译（`shaderCompileMs`）与热态耗时（`warmRunMs`），可传 `--output <path>` 导出 JSON 报告。任一场景摘要或容差不符时以非零退出码终止，并在未跟踪目录 `apps/web/.visual-oracle-out` 写出实际帧、参照帧与差异热力图 PNG。常规运行绝不改写版本库内的黄金帧基线。

### 跨媒体性能与真实工作台基准（`gpu:unified-bench`）

```bash
# 5 轮跨媒体组件资格基准（4K CLAHE、1080p/4K 增强视频、2.5 万标注平移、冷/热拾取、2,000 万点云八叉树与 500 万点框拟合）
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm --dir apps/web gpu:unified-bench

# 真实工作台播放/暂停/继续/重开与精确寻帧采样
UNIFIED_GPU_WORKBENCH_KIND=video \
UNIFIED_GPU_WORKBENCH_URL="http://127.0.0.1:3001/projects/<pid>/annotate?task=<tid>" \
UNIFIED_GPU_WORKBENCH_STORAGE_STATE="/path/to/storage-state.json" \
UNIFIED_GPU_PLAYBACK_MS=2000 \
pnpm --dir apps/web gpu:unified-bench --workbench --playback
```

- **指标与证据分离**：合成组件基准（`gpu:unified-bench`）校验 10 项正确性门禁（CPU 参考 CLAHE 精度、外部 `VideoFrame` 关闭、64×64 GPU 空间网格冷拾取与预热整图热拾取、单通道 2.5 万密集标注平移、八叉树零回读 Range 加载及设备丢失回退释放）；真实工作台 `--workbench`（含可选 `--playback`）采样分开记录访问来源、安全上下文、实际可见底图（原生视频 / `webgpu-overlay` / `webgpu` / `webgl2-media-fallback`）、运行时适配器、硬件视频解码状态、缓冲余量、视频丢帧、主线程长任务与暂停响应。
- **结果判读**：省略 `--playback` 时保留暂停态精确寻帧核对；浏览器未开放硬件视频解码（如 Linux Chrome `hardwareVideoDecodeAdvertised: false`）或适配器信息缺失时分别标记，不把合成基准或无硬件证据的结果等同于真实用户桌面通过。常见适配器与回退异常见[统一 WebGPU 渲染与回退排查](../troubleshooting/webgpu-unified-rendering)。

## 4. BUG 反馈诊断快照

工作台在 `window.__videoWorkbenchDiagnostics` 与 `window.__videoFrameClockDiagnostics` 维护快照，`BugReportDrawer` 提交时自动附带 `[video-workbench-diagnostics]`。重点核对：

- `frameClock.recentSeeks`（帧号、耗时、ready source）与 `frameClock.longTasks`
- `framePreview.cacheHits / cacheMisses`、`timelineMode`、`playbackRate`

## 5. PR 检查建议

改动视频渲染、统一 WebGPU 管线、时间轴、帧预览或 J/K/L 播放时：跑 `video:bench -- --dry-run` 与相关 `engine-gpu` 单测；涉及着色器或 GPU 渲染路径时在真实硬件上运行 `gpu:visual-oracle` 与 `gpu:unified-bench`（并按需追加 `--workbench --playback`），将报告摘要与限制条件附入 PR。
