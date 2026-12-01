---
audience: [dev, operator]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# 图片与视频媒体接口及执行边界

`apps/assets-media` 持有图片（尺寸、缩略图、金字塔）与视频（元信息、时间表、海报、播放副本、帧、分块）派生及缓存清理。主 API 负责认证与 scope；内部控制通过原生 owner 能力复核账号、素材与 Task 可见性。

## 运行模式与协议边界

- **执行器选择**：`ASSETS_VIDEO_EXECUTOR`、`ASSETS_IMAGE_EXECUTOR` 独立选 `celery`（默认）或 `split`；`split` 下 Celery 停止领取，独立执行器轮询原账本（旧 UUID 金字塔队列不受此开关迁移）。`ASSETS_MEDIA_URL` 仅用于独立控制宿主，失败不回退。
- **信封与预算**：视频用 `aap-assets-media/v1`，图片用 `aap-assets-images/v1`（`{schema, ok: true, data}` / `{schema, ok: false, error: {code}}`）。控制 HTTP 不暴露执行、写入或清理能力。请求 ≤ 8 MiB、响应 ≤ 16 MiB、记录页 ≤ 500 项 / ≤ 15 MiB（完整时间表/packet 按页校验游标与完成标志；packet 保持解码序）。
- **租约、发布与来源漂移**：输出写 `media-assets/{job}/g{generation}/a{lease}/`，由源对象条件读 + 内容校验 + 最终 HEAD + DB CAS 共同约束发布。首次 HEAD 绑定对象身份，后续意外覆盖即标记来源漂移并阻断发布（Task 列表不做 S3 HEAD，已知漂移时不发旧 URL）。缺失已就绪对象按匹配 key 条件失效并重建；海报不受临时帧缓存过期影响。

## 部署与范围

先跑迁移、module-data owner 授权与 `infra/docker/assets-grants.sql`（`-v grant_media=1`）；常驻 Celery 与独立执行器角色见[媒体执行角色](/ops/deploy/docker-compose#media-executor-provisioning)。`docker-compose.assets-media.yml` 提供 `assets-video-executor`、`assets-image-executor`、`assets-media-control` 三个 profile：切 `split` 前须停旧领取并确认在途排空（独立容器拒绝 `celery` 值）。常驻 Celery 专用窄 LOGIN 由 `ASSETS_CELERY_VIDEO_DATABASE_URL[_FILE]` / `ASSETS_CELERY_IMAGE_DATABASE_URL[_FILE]` 提供（API/Beat 不挂载）。

```bash
docker compose -f docker-compose.yml -f docker-compose.assets-media.yml \
  --profile assets-video-executor up -d --build --wait assets-media-worker
docker compose -f docker-compose.yml -f docker-compose.assets-media.yml \
  --profile assets-video-executor exec assets-media-worker \
  python -m yoao_assets_media_runtime.worker --healthcheck
```

- `SIGTERM` 停止领取新单位并续租当前单位（须留足退出时间）；`--healthcheck` 仅核对 SQL 身份。
- 内嵌图片控制读 Native 历史代次须配置 `ASSETS_MEDIA_NATIVE_IMAGE_STORAGE_URL` 与 reader token（未配直接拒绝，不猜当前缓存桶）；配置细节见[图片金字塔运行手册](/ops/runbooks/image-pyramid)。

## 图片金字塔与重试契约

- Native 金字塔在受理时冻结 endpoint/bucket/prefix 与身份，后续读写与回收沿用保存目标（切媒体缓存绑定后旧输出仍留原位置）；保存坐标与注册目标不符即拒绝。
- `GET /api/v1/tasks/{task_id}/image-pyramid` 区分 `missing`/`stale`/`inconsistent` 与 ETag（刷新失败继续提供旧输出）。`POST .../retry` 支持 UUID `Idempotency-Key` 返 `202` + `job_id`（`celery_task_id` 仅留兼容空字段；冷却 `429 Retry-After`，并发 `409`）。删除仍被相机/轨迹/视频引用的素材返 `409`。

## 视频跟踪原片输入（`aap-assets-video-tracker-control/v1`）

入口：`POST /v1/video-tracker-inputs/{input,prepare,reference}`（请求 ≤ 64 KiB、响应 ≤ 2 MiB、链接 ≤ 1h，不含原始路径或租约）。

- `prepare` 事务外 HEAD 固定字节身份（准备未完不启推理，每窗重签同保留版本，来源变化失败关闭不切回 Task URL）。取消后停止新窗（普通跟踪部分候选可审，修正取消丢弃）。
- **GC 与租约围栏**：清理同时核对 Jobs execution journal（仅 writer 终结且 execution 已退役或从未启动才解除保留，Annotation pin 独立保留）；默认清理租约 600s（native 60–7200s）。升级/回退领取围栏前须停 `apps/assets-cleanup` 并等旧租约到期（或隔离 S3 删除凭据）。详见[媒体输入升级](/ops/upgrade-guide#media-input-cutover)。

## 图片输入与批量输入清单

- **单图输入（`aap-assets-inputs/v1`）**：`POST /v1/inputs/{accept,find,record,reference,verify-source}` 冻结 Job/Task 版本与来源绑定，输入副本存 versioning 桶（整图与 ROI 共用）。
- **普通图片批量清单（`aap-assets-input-manifest/v1`）**：`POST /v1/input-manifests/{record,page,prepare,seal}`（请求 ≤ 64 KiB、响应 ≤ 2 MiB、每页 ≤ 100 项，按 `next_cursor` 推进）。捕获随 Job 同事务提交（显式 `task_ids` ≤ 200），`selection_digest` 固定逻辑选择，`sealed_digest` 固定最终准备/失败结果。旧预测与已采纳 AI 标注在写入准入通过后才同事务替换；推理结果检查点恢复见[普通批量结果检查点](./module-data#普通批量结果检查点)。
