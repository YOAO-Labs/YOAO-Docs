---
title: 图片金字塔运行手册
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-17
---

# 图片金字塔运行手册

默认由 API 内嵌图片控制、`celery-worker-image-pyramid` 执行，自动生成默认关闭；仅需独立内存 / 临时盘隔离时切至 `assets-images-worker`。派生清理归 `assets-cleanup`。该进程通过 `infra/compose/docker-compose.assets-cleanup.yml` 单独启动（单独调用须带 `--project-directory .`），领取已到期的前缀并在对象删除成功后确认回执。设置 `ASSETS_SOURCE_NETWORK` 可加入现有 Source 网络，未设置时使用 `default`。

## 运行边界与 S3 最小权限

| 身份 | 数据库能力（仅函数，无私表 / 继承） | 对象存储范围 |
| --- | --- | --- |
| 共享控制 `yoao_asset_media_control_client` | 共享控制能力集（视频 / 图片 / 输入 / 清单 / 跟踪） | HEAD/GET 源图与缓存、签短期读 URL（Native 仅执行 Source 签发请求） |
| 图片 Worker `yoao_asset_image_worker_client` | 图片 16 项 + 输入 6 项 | 源桶只读；`image-assets/*`、`image-pyramids/*` 读写与受限列举（不写 / 删源） |
| 清理端 `yoao_asset_cleanup_client` | 11 项清理函数（5 lane：outbox、图片垃圾、Native 保存输出回收、两类输入墓碑） | 仅 DB 签发派生 prefix List/Delete；Native lane 仅执行 Source 签发请求，无 Native 读删权 |
| Source `yoao_asset_source_client`（Native 签名子集） | 3 项 Native 捕获能力 | 仅签发精确保存成员 / 前缀请求，不执行实际 S3 I/O |

- **授权顺序**：迁移至 head → `pg-module-owners-grants.sql`（若模块库）→ `pg-assets-grants.sql -v grant_media=1` 与 `-v grant_image=1`（见[媒体执行角色](../deploy/docker-compose#media-executor-provisioning)）。
- **Native 内建 S3 策略**（`infra/docker/native-source-minio-policy.json`）：仅限缓存桶 `image-pyramids/objects/*` 与 `_aap_managed/media-cache/image-pyramids/objects/*` 的精确读写删、受限 List 与桶级 `ListBucketMultipartUploads`，**显式拒绝 `AbortMultipartUpload` 与 `ListMultipartUploadParts`**；普通清理身份同时拒绝上述两前缀删除。
- **已受理输入桶**（`MINIO_INPUTS_BUCKET` / `ASSETS_MEDIA_INPUTS_BUCKET`，默认 `accepted-inputs`）：**必须启用 versioning**，禁配桶级 lifecycle；清理仅按 `(key, versionId)` 逐版本删除（`s3:versionid` 非空非 `null`）。

### Native 签名与保存输出配置

Source 五项配置须同时设置否则拒启（三 token 互不相同且区别于 `ASSETS_SOURCE_TOKEN` / `ASSETS_SOURCE_IMPORT_VERIFY_TOKEN`，Native access key 区别于普通 Source）：

| 调用方 | 环境变量 | 运行用户 |
| --- | --- | --- |
| 图片执行器 | `ASSETS_IMAGES_NATIVE_STORAGE_URL` + `_TOKEN` / `_TOKEN_FILE` | 所选 worker |
| 共享控制 / API 本地控制 | `ASSETS_MEDIA_NATIVE_IMAGE_STORAGE_URL` + `_TOKEN` / `_TOKEN_FILE` | 10005 / API |
| Assets Cleanup | `ASSET_CLEANUP_NATIVE_STORAGE_URL` + `_TOKEN` / `_TOKEN_FILE`（必填） | 10001 |

默认 secret 文件：`.secrets/assets-source-native-pyramid-{writer,reader,cleanup}-token`、`.secrets/assets-source-native-s3-{access,secret}-key`、`.secrets/assets-{cleanup,images,media-native-image}-native-storage-token`。

## 启动与健康检查

- 默认栈：`ASSETS_IMAGE_EXECUTOR=celery`，检查 `docker compose ps celery-worker-image-pyramid`。
- 分离执行（停受理并排空旧执行器后切 `ASSETS_IMAGE_EXECUTOR=split`，默认轮询 `ASSETS_IMAGES_POLL_SECONDS=5`）：

```bash
images_stack() {
  docker compose -f docker-compose.yml -f infra/compose/docker-compose.assets-source.yml \
    -f infra/compose/docker-compose.assets-media.yml -f infra/compose/docker-compose.assets-cleanup.yml \
    -f infra/compose/docker-compose.assets-native.yml --profile assets-image-executor "$@"
}
images_stack up -d --build --wait assets-source assets-images-worker assets-cleanup
images_stack exec assets-images-worker python -m yoao_media_images_runtime.worker --healthcheck
images_stack exec assets-cleanup python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/health/ready', timeout=2)"

# 宿主直启入口
uv run --project apps/media --extra runtime --extra server python -m yoao_media_runtime
ASSETS_IMAGE_EXECUTOR=split uv run --project apps/media --extra runtime python -m yoao_media_images_runtime.worker
```

## 动态保存目标与 Native 清理

媒体缓存用途绑定仅决定**新** Native 输出目标；每项输出在受理时固化 `endpoint_url / bucket / key_prefix / prefix / storage_identity`，后续读写 / 核验 / 回收一律沿保存目标（切绑定 A→B 后旧输出仍在 A 读与收）。

- **Cleanup Native lane 严苛语义**：按到期保存输出不可变成员页运行（仅 `written`/`verified` 且生产 I/O 已关闭者可退休，`submitted`/`unknown` 永不领取）→ 完整 GET 核验 size / SHA / ETag / VersionId → 精确删除 → 条件 HEAD 证实缺失 → 有界列举前缀对象 / 版本与桶级双游标分页核对 multipart 零残留。
- **MinIO 限制警告**：当前仓库固定 MinIO 构建的 `ListMultipartUploads` 实测越界分页且重启丢失内存列表，**不满足 Native 清理后端资格**，启用 Native 回收前须使用通过[Native 目标资格](../deploy/storage-candidate-poc#native-输出目标的单独资格)的候选后端。

## 策略默认值与有界回填

| 变量 | 默认值 | 说明 |
| --- | ---: | --- |
| `IMAGE_PYRAMID_AUTO_GENERATE` | `false` | 新图自动金字塔受理开关 |
| `IMAGE_PYRAMID_PROFILE_VERSION` / `NORMALIZATION_VERSION` | `pyramid-v1` / `exif-autorotate-srgb-v1` | profile 与 EXIF/sRGB 归一化版本（须全局一致） |
| `IMAGE_PYRAMID_OPTIONAL_PIXELS` / `REQUIRED_PIXELS` | `16,777,216` / `50,000,000` | 可选 / 必须使用金字塔像素门槛 |
| `IMAGE_PYRAMID_MAX_PIXELS` / `MAX_DIMENSION` / `MAX_TILES` | `300M` / `32,768` / `20,000` | 解码与单代 tile 硬上限 |
| `IMAGE_PYRAMID_MAX_{SOURCE,DERIVED,TEMP}_BYTES` | `8` / `8` / `12 GiB` | 源 / 派生 / 临时空间上限 |
| `IMAGE_PYRAMID_{JOB_TIMEOUT,LEASE,RETRY_COOLDOWN,URL_EXPIRY}_SECONDS` | `1800 / 2100 / 300 / 900` | 租约须 > 超时 |
| `IMAGE_PYRAMID_GC_GRACE_HOURS` / `VIPS_CONCURRENCY` | `24h` / `4` | 退休保留期 / libvips 并发 |

```bash
cd apps/api
PYTHONPATH=. uv run python scripts/backfill_image_pyramids.py --owner-kind dataset_item --dataset-id <dataset-uuid> --dry-run --limit 100
PYTHONPATH=. uv run python scripts/backfill_image_pyramids.py --owner-kind dataset_item --dataset-id <dataset-uuid> --limit 100 --accepted-before 2026-10-19T00:00:00Z
PYTHONPATH=. uv run python scripts/backfill_image_pyramids.py --owner-kind dataset_item --dataset-id <dataset-uuid> --cursor <next-cursor-uuid> --limit 100 --accepted-before 2026-10-19T00:00:00Z
PYTHONPATH=. uv run python scripts/backfill_image_pyramids.py --owner-kind task --dry-run --limit 100
```

每页换新 `--operation-id`（`asset_image_operations` 保存不可变受理回执）；独立 `task` 须先有已登记 `TaskOriginal`。

## 观测、排障与紧急暂停

- **Prometheus**：仅 `image_pyramid_api_requests_total{operation,outcome}` 与 `image_pyramid_asset_url_items_total{kind}`；启用独立控制端时可用 `curl --fail -sS -H "Authorization: Bearer $ASSETS_MEDIA_TOKEN" -H 'Content-Type: application/json' -d '{}' "$ASSETS_MEDIA_URL/v1/images/commands/read_image_usage"` 查 SQL 占用读数。
- **前端 BUG 诊断**：核对 `Large Image Tile Diagnostics` 与 `Workbench Raster Resource Diagnostics`（`invariantOk=true`、低/标/高档 hard budget `192/384/768 MiB`、hidden freeze `10/15/30s`，离开任务后须全部归零）。
- **常见拒绝码**：`no_readable_original` / `content_unverified`（核验原件）、`pyramid_authority_unrecorded`（重发起）、`image_pyramid_storage_unpinned`（旧无归属代显式重试）、`storage_operation_unsettled`（排查未收尾物理操作，禁删账本）。
- **紧急暂停**：关 `IMAGE_PYRAMID_AUTO_GENERATE`、停重试/回填与图片执行器，保留控制 / 清理与账本；暂停浏览器切片将 `VITE_EXPERIMENTAL_LARGE_IMAGE_TILES=false` 后重建 Web。停用 Native 前保持 signer 直到 Cleanup 排空。
