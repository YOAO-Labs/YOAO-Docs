---
title: Mask 字节接口
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# Mask 字节接口

`apps/assets-mask-content` 为内部字节服务（协议 `aap-assets-mask-content/v1`），公开任务/标注/预测/追踪 Mask 端点经由本协议读写对象。单进程固定单一角色（`content` 或 `cleanup`）、单一 bearer token 与受限 S3 身份，不连业务 SQL。

## 角色、操作与格式预算

入口：`POST /v1/mask-content/{operation}`（`{schema, ok: true, data}` / `{schema, ok: false, error: {code}}`）。

| 操作 | 角色 | 行为 |
| --- | --- | --- |
| `put` / `get` | `content` | 条件写入/读取并复核规范 `{encoding:"coco_rle", size:[h,w], counts:[...]}`（损坏对象不静默覆盖） |
| `list` / `delete` | `cleanup` | 游标列举（≤ 1000/页）/ 按观测 ETag 与修改时间条件删当前逻辑键（禁写内容） |

- **对象键与限额**：`raster-masks/sha256/{sha[0:2]}/{sha[2:4]}/{sha}.json[.gz]`（兼容旧 `coco_rle_gzip`）。规范 JSON ≤ **4 MiB**、压缩 ≤ **8 MiB**、gzip 展开比 ≤ **20**、runs ≤ **100 万**；单进程并发 1（忙返 `503`）。
- **归属模式**：配置 `ASSETS_MASK_CONTENT_URL` 时 API 仅走独立 owner（失败不回退，对象在 `raster-masks/sha256/...`）；未配置时走 API 自身保存归属（`raster-masks/objects/{uuid}.json[.gz]`，见[持久 RLE 归属](/dev/concepts/storage-connections#持久-rle-的独立归属与发布保护)）。切换模式不迁移、不双写。部署边界见[独立部署台账](/dev/concepts/module-deployment#mask-内容字节服务)。
- **S3 策略红线**：cleanup 身份 IAM 必须显式 Deny `s3:DeleteObjectVersion`（同步 `scripts/mask_content_s3_policy.py`），绝不物理删历史版本。

## 持久回收协议（`aap-assets-mask-gc/v1` & `aap-labeling-mask-gc/v1`）

- 清理端提供 `POST /v1/mask-gc/{scan,execute,status}`（≤ 1000 项/页、≤ 1 MiB）。执行前条件创建不可变 `raster-mask-gc/v1/<operation_id>/request.json` 抢占唯一执行权，结果写 `receipt.json`（`deleted`/`missing`/`content_changed`）；丢失回包保留待定态，绝不凭后续 HEAD 不存在补造成功。
- Labeling 侧维护每键代次、删除意图与引用根（含区域审核、跟踪输入与上传预约）；预检与最终写匹配同代次，冲突返 `409`。独立协调运行时 `apps/labeling-mask-gc` 暴露 `POST /v1/mask-gc/{run,progress}`（`LABELING_MASK_GC_URL/TOKEN` 启用，不回退本地）：`scan_pages` 1–20（默认 1）、`delete_limit` 1–100（默认 100）、`dry_run`（`after_key` 仅 dry-run 可传）。默认 Celery Beat `purge_unreferenced_raster_masks` 仅维护已登记保存目标，不扫历史 SHA 对象。

## 手动回收运行入口 {#mask-gc-operator}

先迁移至 head 并应用 `module-data-grants.sql` 与 `labeling-grants.sql`（`-v grant_mask_gc_data=1`），准备好权限 `0700` 目录下的私有 env 与 secret 文件（`LABELING_RUNTIME_MASK_GC_DATABASE_URL_FILE`、`LABELING_RUNTIME_MASK_GC_CONTROL_TOKEN_FILE`、`MASK_CLEANUP_TOKEN_FILE`、`MASK_CLEANUP_S3_ACCESS_KEY_FILE`/`SECRET_KEY_FILE`、`MASK_CONTENT_S3_ENDPOINT_URL`/`BUCKET`）：

```bash
docker compose --env-file "$HOME/.config/yoao/mask-gc.env" -p yoao-mask-gc \
  -f docker-compose.assets-mask-content.yml -f docker-compose.labeling-mask-gc.yml \
  --profile mask-gc up -d --build --wait labeling-mask-gc
```

仅监听回环 8771 且关闭自动轮询；预览先传 `dry_run=true`，`python -m yoao_labeling_mask_gc_runtime --once` 会执行真实**写入**回收。
