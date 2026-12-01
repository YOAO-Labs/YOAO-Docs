---
title: 视频工作台性能回归
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-10-19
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

## 3. BUG 反馈诊断快照

工作台在 `window.__videoWorkbenchDiagnostics` 与 `window.__videoFrameClockDiagnostics` 维护快照，`BugReportDrawer` 提交时自动附带 `[video-workbench-diagnostics]`。重点核对：

- `frameClock.recentSeeks`（帧号、耗时、ready source）与 `frameClock.longTasks`
- `framePreview.cacheHits / cacheMisses`、`timelineMode`、`playbackRate`

## 4. PR 检查建议

改动视频渲染、时间轴、帧预览或 J/K/L 播放时：跑 `video:bench -- --dry-run`，用 ≥ 1080p 夹具录 Performance trace，将 `test-results/video-bench/<run-id>/` 与 trace 附入 PR。
