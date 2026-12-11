---
title: 超大图金字塔派生资产
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-11
---

# 超大图金字塔派生资产

图片金字塔将超大源图转换为按视口加载的 overview 与多级 WebP tile（派生资产可重建，原图与标注坐标为权威真值；小图继续走 single-image 路径）。运维排查见[图片金字塔 Runbook](/ops/runbooks/image-pyramid)。

## 可复现开发夹具

`apps/web/scripts/image-bench/fixtures.json`（`realLargeImages`）固定三张基准大图（高熵 RGB、超宽 JPEG、超高 RGBA 竖图）的尺寸、SHA-256 与来源。仅限 dev/staging（production 拒绝，不覆盖已占用 display ID）：

```bash
pnpm --filter web image:seeds
cd apps/api
PYTHONPATH=. uv run python scripts/seed_large_images.py \
  --enqueue-pyramids --wait-seconds 1800
```

## 所有权、代次与物理存储隔离

- **资产与代次**：`image_pyramid_assets` 按 `(DatasetItem | TaskOriginal, profile_version)` 唯一；`asset_image_jobs` 管作业，`image_pyramid_generations` 为交付投影（`pending → building → ready | failed`，同 asset 同时最多 1 个活动构建）。同源重建期间旧 active 继续服务，源被替换后旧 active 立即失效。
- **物理输出隔离（`image_pyramid_outputs`）**：无业务级联外键，分配时固定位置/端点/桶/UUID 前缀（`image-pyramids/objects/{output_id}/{manifest.json,overview.webp,tiles/{level}/{x}/{y}.webp}`），不随 `media-cache` 用途切换迁移历史输出；凭证归 Source，执行器与清理器不接触连接密文。

## 源规范化与 Manifest 合同

- **原件核验与生成**：Worker 经 canonical resolver 条件读取并核对已登记 SHA-256 后由 **pyvips/libvips** 生成（Pillow 仅用于小图缩略图/header probe，不做超大图兜底）：应用 EXIF autorotate、转 sRGB（保留 alpha）、拒绝多页图、若结果逻辑尺寸与库内已有尺寸不符则稳定失败（不改标注坐标）。
- **Manifest（`aap-image-pyramid/v1`）**：full-resolution-first、二次幂 `scaleFactor`、`512×512` core tile（允许 `1px` overlap）、WebP 编码、带 `generation` / `profile_version` / 内容摘要，**不含 bucket/key/host/签名 URL**（客户端禁止自拼 key）。

## 客户端视口调度与 API 边界

Task 层解析为 `single` / `pyramid` / `pyramid-pending` / `pyramid-failed`（普通大图未就绪时仅用 overview/thumbnail/blurhash，不自动下整张原图）。常规金字塔切片走逻辑坐标批签（≤128）→ fetch/Blob（已校验切片优先读写本地 OPFS `image-tiles-v1`）→ `createImageBitmap`（失败回退 `HTMLImageElement`）。背景路径不读 `navigator.gpu`，与 Mask 计算及跨模态媒体缓存共享[栅格资源协调账本](./raster-resource-coordination)（[ADR-0063](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0063-konva-viewport-image-tiles.md)、[ADR-0064](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0064-task-scoped-raster-resource-coordination.md)）。

### 客户端分块 TIFF / BigTIFF / COG 渐进回退与隔离式画面增强

- **HTTP Range 渐进切片回退（`stage/clientTiffRangeParser.ts` + `stage/clientTileFallback.worker.ts`）**：当图片处于 `pyramid-pending` 或 `pyramid-failed` 且原件 URL 为支持 HTTP `206 Range` 的分块 Classic TIFF（`42`）/ BigTIFF（`43`）/ COG 时，`useWorkbenchImageSource` 自动探测 IFD / SubIFD 生成与 `ImagePyramidManifestV1` 同构的客户端清单，由独立 Worker 仅按视口 Range 拉取并解码可见瓦片（支持无压缩、Deflate、`JPEG`、`WebP` 与 8/16-bit 通道解包，解码结果同样写入 OPFS `image-tiles-v1`）。一旦服务端权威 `aap-image-pyramid/v1` 就绪，即无感切回服务端金字塔，不中断标注草稿。
- **隔离式影像增强（`stage/shared/mediaImageEnhancer.ts`）**：移除了此前作用于 `ImageStage.module.css` `.root` 的全局 CSS 滤镜；亮度、对比度、反色（Tier A）以及 Gamma（`0.4–2.5`）与分块双线性局部对比度增强 CLAHE（Tier B）仅作用于底图/瓦片层（`KonvaImageTileLayer` / `bg` `<Layer>`），矢量标注、掩码与控制手柄始终保持原始语义色；同时暴露 `MediaRasterFrame` 联合契约（`bitmap` / `scalar16` / `multiband`）供未来 16-bit 医学与多波段遥感影像接入。

| 调度维度 | 规则与预算 |
| :--- | :--- |
| **LOD 滞回** | `viewport scale × scaleFactor × dpr`，`0.75..1.25` 保持当前层级防抖 |
| **解码缓存（低/标/高）** | `32 / 64 / 128 MiB`（`w × h × 4`），可见 tile pin，其余 LRU 淘汰（先移出绘制列表再 `close()`） |
| **并发与批签** | 并发 `2 / 4 / 6`，单次 `asset-urls` 批签 `≤128` 项；失败重签一次，`5s` 冷却后自动重试 |

API 端点（经 `ImagePyramidApiPort` 投影，携带 opaque `source_snapshot`、`profile_version` 与 ETag；Minimap/评论/邻帧用 overview，ML/导出/下载用 original）：

```text
GET  /api/v1/tasks/{task_id}/image-pyramid
POST /api/v1/tasks/{task_id}/image-pyramid/asset-urls   # 最多 128 项逻辑坐标
POST /api/v1/tasks/{task_id}/image-pyramid/retry        # UUID 幂等键，失败含冷却与限流
```

## 执行流水线与五路 Cleanup 回收

`yoao_media_images_runtime.worker`（初始并发 1；`image-pyramid` Celery 队列仅作唤醒）按 `Asset → Generation → Output` 锁序执行：取 DB lease 与输出 owner → durable Permit 下核验原件 → libvips 生成 → 上传 tile/overview → 最后上传 manifest 并逐文件读回 SHA/大小 → 真实关闭句柄 → 短事务复验并发布。

每日 reconciliation 清理非 active 旧代，无引用输出进入退役宽限期后由独立 Cleanup 第五 lane（无 API/Celery 回退）按 Source 精确条件 GET 校验后删除、条件 HEAD 证明不存在、有界列举确认成员页为空（`image-pyramids/` 不走普通媒体缓存固定 TTL 生命周期）。
