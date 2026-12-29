---
title: 对象存储桶布局（S3 / RustFS）
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 对象存储桶布局（S3 / RustFS）

平台默认对象存储为 **RustFS 1.1.0**（兼容 MinIO / S3 / OSS），按九种用途管理对象存储（另设 `accepted-inputs` 独立已受理输入桶）。下表列出默认部署桶；已开放用途可绑定登记的全局 S3 目标或共用物理桶，实际对象地址始终以各自持久化记录为准，不能从用途名或当前绑定反推历史位置。

## 桶清单与职责矩阵

| 桶名              | 环境变量                     | 存储数据类型                                     | Key 前缀约定                                                                                                                                                                                                                         | Lifecycle 过期策略                                                    | 备份建议                                           |
| ----------------- | ---------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- | -------------------------------------------------- |
| `annotations`     | `S3_BUCKET`               | 标注任务源文件、评论附件、标注引导手册资产       | `{project_id}/{task_id}/...`、`__aap_task_originals__/{task_id}/{creation_id}/payload`、`comment-attachments/{aid}/...`、`projects/{pid}/guide/...`、`raster-masks/...`                                                              | 评论附件由独立 owner 执行 90 天保留 + 7 天软删宽限，无前缀 lifecycle  | **备份**                                           |
| `datasets`        | `S3_DATASETS_BUCKET`      | 数据集源文件（图像/视频/点云/传感器标定）        | `__aap_managed_datasets__/{dataset_id}/_objects/{upload_id}/{relative_path}`；历史真实键保留                                                                                                                                         | 永久                                                                  | **备份**                                           |
| `bug-reports`     | `S3_BUG_REPORTS_BUCKET`   | 快捷 Bug 反馈截图附件                            | `bug-report-attachments/{user_id}/{uuid}-{name}`（外部目标加 `_aap_managed/bug-reports/`）                                                                                                                                           | `bug_attachment_storage` 独立执行 180 天保留，不挂整桶规则            | 不备份                                             |
| `media-cache`     | `S3_MEDIA_CACHE_BUCKET`   | 原图缓存、目录预览、缩略图、图片金字塔、视频派生 | 外部目标 `_aap_managed/media-cache/` 下分 `original-cache/v1/`、`thumbnails/objects/`、`image-pyramids/objects/`、`video-derivatives/objects/`；旧路径保留                                                                           | 仅旧 `videos/` 沿用 30 天规则；新 owner 按各自 TTL/退休合同清理       | 缓存不代替原件备份；按归属责任保护                 |
| `audit-archive`   | `S3_AUDIT_ARCHIVE_BUCKET` | 审计日志冷分区归档                               | `{YYYY}/{MM}/{archive_uuid}.jsonl.gz`                                                                                                                                                                                                | **永久**（合规保留）                                                  | **强备份**（建议开启 Versioning + Object Lock）    |
| `import`          | `S3_IMPORT_BUCKET`        | 预标注与数据集/Mask 格式导入临时中转             | `prediction-inputs/{attempt}/{original\|crops}/...`、`mask-formats/...`                                                                                                                                                              | 预标输入启用版本控制按固定版本清理；已移除整桶 7 天规则               | 恢复演练保留责任记录、元信息与内容                 |
| `export`          | `S3_EXPORT_BUCKET`        | 异步导出包与独立媒体交付                         | 一次性 Key（外部目标加 `_yoao_managed/export/`）                                                                                                                                                                                     | `ExportOutput`/`ExportMediaBundle` 执行 7 天期限，默认桶留 7 天兜底   | 不备份（短生命周期）                               |
| `avatars`         | `S3_AVATARS_BUCKET`       | 用户头像（`256×256` WebP，单对象 ≤ 40 KB）       | `{token}.webp`（32 位十六进制随机 token）                                                                                                                                                                                            | **永久，不挂 Lifecycle**；换头像由 API 显式删旧对象                   | **备份**                                           |
| `training`        | `S3_TRAINING_BUCKET`      | 在线学习冻结媒体、训练包、权重、预览、评估       | `projects/{pid}/datasets/{vid}/media/`、`.../attempts/{aid}/dataset.zip`、`projects/{pid}/runs/{rid}/attempts/{aid}/`、`projects/{pid}/previews/{preview_id}/`、`projects/{pid}/sample-evaluations/{eid}/`、`.../active-learning/...` | **永久，不挂 Lifecycle**                                              | **与数据库一同强备份**                             |
| `accepted-inputs` | `S3_INPUTS_BUCKET`        | Assets 已受理固定版本输入对象                    | `{input_id}/g{generation}/a{lease_id}/source`                                                                                                                                                                                        | 不挂自动过期；**必须启用对象版本控制**（严禁应用到 `media-cache`）    | 按输入回执与引用保留，不可与派生缓存同桶           |

- **`avatars`**：`GET /api/v1/avatars/{token}` 免鉴权、强缓存，基于 128 位随机熵 Capability URL（不含 user_id/PII，仅返回 `image/webp`）。对象数显著高于用户数时排查 `users.avatar_ref` 孤儿对象。
- **`accepted-inputs`**：存储初始化与 worktree `init/up` 均核验该桶开启 versioning；按固定 `VersionId` 读取/签名，不配置生命周期删版本或删除标记，由引用感知保留流程清理。
- **独立 Task 原件**：浏览器先直传 `import` 暂存，核验封存后写入 `annotations` 用途的 `__aap_task_originals__/{task_id}/{creation_id}/payload` 并登记独立 `TaskOriginal`；删除 Task 不按前缀删原件。

## 读写路由规则

- **写入侧**：已开放用途分配时固定当前绑定目标，后续服务与 Worker 沿保存 owner 写入，已有及在途对象不改向。
- **预测输入与导入暂存**：`PredictionInputLease` 上传前持久登记 `import` 位置（外部目标 `_aap_managed/import/`），结束主动回收，失败/过期由 `cleanup` 队列按保存位置与准确版本清理；已移除整桶 7 天过期规则。已发布的 Dataset/Task 直传原件暂存副本（`dataset-uploads/<uuid>/source`、`task-uploads/<uuid>/payload`）由 `services/import_staging_cleanup.py` 与 `app.workers.import_staging_cleanup` 仅对满 1 天且核验已发布的对象执行受控回收；`MaskFormatUpload`/`MaskFormatImport` 的远端暂存当前不自动 GC。完整预算见[预测流水线](../concepts/prediction-pipeline.md#crop-投递通用化)。
- **完整原图缓存**：以 `original_cache` `AssetLocation` 登记，独立配额/TTL 账本 + `cleanup` 队列回收，不挂桶级过期。详见[完整原图缓存的资源归属](../concepts/storage-connections.md#完整原图缓存的资源归属)。
- **读取侧**：新 `media-cache` 输出沿保存引用选客户端，浏览器走同源短期能力 URL。`StorageService.bucket_for_cache_key(key)` 仅兼容旧路径，带新 owner 或受控根的路径禁止落入此兜底或按当前绑定猜读：

```python
MEDIA_CACHE_PREFIXES = (
    "thumbnails/",
    "videos/",
    "playback/",
    "media-assets/",
    "image-pyramids/",
)
```

## 对象前缀所有者与删除边界

SQL 行删除、bucket lifecycle、引用感知 GC 与外部源清理互不替代；表中「＋」表示直接拼接（不含空格）。

| 桶 / key 家族               | 形状                                                                                                                                                                    | 所有者与删除责任                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| annotations：旧任务源对象   | `{project_id}/{task_id}/...`                                                                                                                                            | labeling 历史引用；解绑不递归清空源字节                                                                 |
| annotations：指南资产       | `projects/{project_id}/guide/` ＋ `{uuid}-{safe_name}`                                                                                                                  | workspace 登记/移除                                                                                     |
| annotations：评论附件       | `comment-attachments/` ＋ `{annotation_id}/` ＋ `{uuid}-{safe_name}`                                                                                                    | labeling；软删清理与保留期分别执行                                                                      |
| annotations：内容寻址 Mask  | 逻辑键 `raster-masks/sha256/` ＋ `{sha[:2]}/{sha[2:4]}/` ＋ `{sha}.json[.gz]`；物理对象 `raster-masks/objects/` ＋ `{uuid}.json[.gz]`                                   | labeling；按原生引用根、24h 宽限、持久围栏与精确回执 GC，不挂整桶过期                                   |
| datasets：canonical 源文件  | `__aap_managed_datasets__/{dataset_id}/_objects/{upload_id}/{relative_path}`；trusted 根 `__aap_trusted_nuscenes__-` ＋ `{dataset_id.hex}/`                             | assets；删 Dataset 不递归删 canonical 对象，外部连接器源无删除授权                                      |
| accepted-inputs：已受理输入 | `{input_id}/g{generation}/a{lease_id}/source`                                                                                                                           | assets 固定 `VersionId` 与摘要；labeling 预测/标注引用阻止过期回收                                      |
| media-cache：普通派生媒体   | `thumbnails/`、`playback/`、`videos/{item_id}/{frames\|chunks}/`；新目标 `original-cache/v1/`、`thumbnails/objects/`、`video-derivatives/objects/`                      | assets；帧/chunk 可重生，`playback/` 与普通缩略图入库物化，丢失需重跑物化                               |
| media-cache：图片金字塔     | `image-pyramids/objects/` ＋ `{output_id}/`（含 `tiles/`、`overview.webp`、`manifest.json`）                                                                            | assets；按 generation/lease 发布、按捕获前缀清理，不删源图；解绑仅通过 `asset_storage_deletions` 删 Task 自有金字塔 |
| bug-reports：附件           | `bug-report-attachments/` ＋ `{user_id}/` ＋ `{uuid}-{safe_name}`                                                                                                       | issues；SQL 删除不立即删对象，由 180 天保留清理                                                         |
| audit-archive：冷分区       | `{YYYY}/{MM}.jsonl.gz`                                                                                                                                                  | audit；先确认上传再删热分区                                                                             |
| import：预测输入/导入暂存   | `prediction-inputs/` ＋ `{attempt}/` ＋ `original\|crops/`；`mask-formats/` ＋ `{project_id}/{user_id}/` ＋ `{uuid}/{safe_name}`                                        | inference（`PredictionInputLease`）与 labeling 导入暂存，非真值                                         |
| export：导出包              | `{media}/{project_id}/` ＋ `{async_job_id}.zip`                                                                                                                         | exporting；产物索引与 7 天清理分别执行                                                                  |
| avatars：身份源对象         | `{opaque_upload_token}.webp`（`users.avatar_ref=upload:{token}`）                                                                                                       | identity；新对象 → SQL 提交 → best-effort 删旧对象                                                      |
| training：冻结数据          | `projects/{project_id}/` ＋ `datasets/{version_id}/` ＋ `media/{task_id}` 与 `attempts/{attempt_id}/dataset.zip`                                                        | learning datasets；版本/attempt 与保留引用控制删除准入                                                  |
| training：训练运行          | `projects/{project_id}/` ＋ `runs/{run_id}/` ＋ `attempts/{attempt_id}/{inventory}` 与脱敏日志                                                                          | learning runs；删除意图同事务记录，提交后清理对象                                                       |
| training：预览              | `projects/{project_id}/` ＋ `previews/{preview_id}/{output}`                                                                                                            | learning previews；到期清理 + 晚到 PUT 宽限                                                             |
| training：样本评估          | `projects/{project_id}/` ＋ `sample-evaluations/` ＋ `{run_id}/{attempt_id}/{sha}.json`                                                                                 | learning sample-evaluations；保留冻结对象身份                                                           |
| training：主动学习媒体      | `projects/{project_id}/` ＋ `active-learning/{round_id}/` ＋ `media/{ordinal}.png`                                                                                      | active-learning；报告在 Attempt JSON，无独立媒体 GC                                                     |

> 外部 S3/SFTP 连接器仅为 assets 只读/复制入口，不授予删除外部 canonical 对象权限；对象 key 不作为授权依据。

## 非对象存储状态

| 介质 / 命名空间                                                         | 所有者与真值                                                                 | 故障 / 清理边界                                                     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Redis：`token_bl:{jti}`、`token_gen:{user}`、`login_failed:{ip}`        | identity 凭据失效与登录防护                                                  | 与 SQL 非同一事务                                                   |
| Redis：`bug:reopen:*`                                                   | issues 重开配额                                                              | 先于 SQL 写入，不随 SQL 回滚撤销                                    |
| Redis：`ml-router:v1:*`、`gpu-arbiter:v1:*`                             | inference 路由、队列、lease、控制回执                                        | 过期 lease/移除队列不等于子进程已退出                               |
| Redis：进度通道、`notify:{user}`、frame-preannotate 计数                | 观测与派送通道；真值在 SQL                                                   | pub/sub 不持久重放                                                  |
| Redis：`export-build:*`、`celery:hb:*`、ML stats 订阅/锁                | exporting、worker、观测协调                                                  | 按 token/TTL 释放；心跳不替代进程退出证明                           |
| Celery broker / result backend                                          | 作业传输（可与业务 Redis 分离）                                              | 内部 key 布局属 Celery，无 SQL/broker 原子性                        |
| DuckDB：`sync_state`、`task_events`、`audit_logs`                       | insights 可重建 PG 读投影（API 只读）                                        | high-watermark 分步维护，非跨介质事务                               |
| executor SQLite：`metadata`、`telemetry`、`logs`                        | 训练执行器单 attempt 缓冲                                                    | 接收/ACK 确认，非取消或 GPU 租约所有者                              |
| executor 文件系统                                                       | `executor.json`、`assignment.json`、journal、checkpoint/artifact/finish 回执 | fsync/rename 与 HTTP/SQL 分阶段确认；GPU 子进程退出后才释放锁       |
| backend 权重/receipt/缓存卷                                             | 五个推理服务各自持有                                                         | 原子 rename、文件锁与进程内 epoch 门禁                              |
| 进程内缓存 / 池                                                         | `ManagedLruPool`、tracker 会话、设置/训练产物缓存                            | 可回收，不取代 SQL 真值                                             |

跨介质事务边界见[事务与外部副作用边界](../concepts/backend-layers#事务与外部副作用边界)；入口台账见[仓库地图](../concepts/repository-map#公开契约与入口台账)。

## 从旧版单桶布局迁移

仅适用于未建立独立归属的旧单桶布局（已保存固定引用的对象须走迁移/恢复合同）。`videos/` 帧与分片可按需重生；`playback/` 与 `thumbnails/` 由 `generate_video_metadata` 入库一次生成、不惰性重建，排除在 30 天过期之外：

```bash
# 1) 派生媒体缓存：datasets → media-cache
mc mirror --remove-source datasets/thumbnails/  media-cache/thumbnails/
mc mirror --remove-source datasets/videos/      media-cache/videos/
mc mirror --remove-source datasets/playback/    media-cache/playback/

# 2) 审计冷归档：annotations/audit-archive/ → audit-archive/
mc mirror --remove-source annotations/audit-archive/  audit-archive/
```

## 软删评论附件清理

每天 03:00 UTC 的 `purge_soft_deleted_attachments`（`cleanup` 队列）每次无序取最多 500 条 `is_active=false` 且 `updated_at < now() - 7d` 的评论（空附件占名额但跳过）。原样传 JSON 项 `storage_key` 给对象存储（RustFS / S3）；单对象删除异常记日志但仍清空行，无重试/outbox，全部清空后单次 SQL 提交（非跨介质原子）。

## Raster Mask 引用与清理

内容寻址逻辑键 `raster-masks/sha256/{sha[:2]}/{sha[2:4]}/{sha}.json[.gz]`，物理对象 `raster-masks/objects/{uuid}.json[.gz]`（均在 `S3_BUCKET`，另存规范 RLE 与字节双份 SHA/大小回执）。`RasterMaskRetentionWorkflow` 先执行领域过期再调用持久回收协调器，以下引用根阻止回收：

| 引用来源                                   | 受保护记录                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 标注 `geometry`                            | `is_active=true`（不按类型/来源/取消标记排除）                                                               |
| 预测 `result`                              | 全部记录（含已拒绝候选）                                                                                     |
| 未结算批量结果与运行中跟踪输出             | raw/prepared 结果及 running Job 临时根                                                                       |
| 视频追踪 `staged_result`                   | `pending_review`、`partially_reviewed`、`cancelled`                                                          |
| AI Mask 采纳 `response_json`               | `expires_at > now()`                                                                                         |
| Mask revision `geometry`                   | `expires_at > now()`（含 PostgreSQL `infinity`）                                                             |
| Mask 质检 `source_snapshot`                | `pending`、`running`                                                                                         |
| Mask 质检问题 `region_mask_ref.object_key` | 全部状态（解决问题不自动释放）                                                                               |
| 审核范围与受理跟踪输入                     | 审核范围存在；输入按固定作业/候选/派生标注原生保留判定，异常时保守保留                                       |
| Mask 修复 `plan_json`                      | `planned` 未过期；`pending/running/rolling_back`；或 `completed/partial/rollback_failed` 且回滚期限未过      |

- **过期规则**：采纳回执、转换计划、revision 按 `expires_at <= now()`；追踪候选按 `completed_at <= now() - 24h`（pending/partially_reviewed 转 `discarded`，`cancelled` 保持并清空候选且推进 revision）。转换预检计划本身不作额外对象根。
- **调度与 `dry_run` 差异**：Celery 任务每天 03:20 UTC（`cleanup` 队列）先提交领域过期再调协调器——**Celery `dry_run=True` 仍会提交领域过期，独立回收服务的预览完全只读**。`expired_tracker_candidates` 是受影响行数而非物理删除数。
- **扫描、宽限与围栏**：对象 `LastModified` 必须严格早于 24 小时宽限（等于或未知均保留）；每轮 1–20 页 × 最多 1000 项、独立领取 1–100 次删除（默认 1 页 / 100 次）。删除前先写意图、递增每键代次并建持久围栏，字节端以不可变操作 UUID 条件删除并落终态回执；超时/重启/HEAD 404 均不补造完成事实。Celery `SUCCESS` 仍可能带非零 `errors`。

## 容量监控与九用途切换

- **用途绑定**：`GET /api/v1/storage-locations/bindings` 返回位置配置修订、用途绑定代次与九用途映射（共享桶不合并行）。`read_policy=consumer_owned_compatibility` 保留固定定位；九用途（`avatar` / `bug_attachment` / `audit_archive` / `export` / `import` / `dataset` / `media_cache` / `annotations` / `training`）使用 `write_policy=current_binding`，通过对应 `reviewed_*_switch` 预览确认切换（历史头像定位缺失时阻断头像切换）。
- **统计口径**：平台对象字节读持久盘点快照，已采纳源索引规模按准确来源地址去重并分列；刷新只读已有记录、不同步列桶；外部目标 B 不计入默认部署 A 的九桶总量。

<span id="平台对象占用快照" aria-hidden="true"></span>

## 存储迁移、容量分类与增量账目索引

受控迁移、六分类盘点、受控增量记账与 `schema2` 外部前缀契约详见[存储迁移、站点 Agent 与容量观测](../concepts/storage-migration-and-ops)与[原件验证读取、缓存与保留回收](../concepts/original-access-and-retention)：

| 主题                         | 核心模型 / 服务                                                               | 架构与契约入口                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 任务推进观测                 | `AsyncJob.last_progress_at`、`storage_job_progress.py`                        | 5 类任务仅实际 marker 推进刷新，900s 无进展告警，见[容量观测](../concepts/storage-migration-and-ops) |
| 来源故障与窗口观测率         | `storage_fault_states`、`StorageObservationBucket`                            | 稀疏故障水位 + UTC 日回源/预览成功率，见[原图与预览的窗口观测率](../concepts/storage-migration-and-ops#原图与预览的窗口观测率) |
| 迁移清单与复制批次           | `StorageMigrationInventory`、`StorageMigrationCopy`、`StorageMigrationWindow` | 32 MiB 清单、27 家族引用配对、源端写封闭，见[最终清单与复制封存](../concepts/storage-migration-and-ops#最终清单与复制封存) |
| 已封存读取映射与九用途切换   | `StorageMigrationReadPublication`、`StorageMigrationCutover`                  | `PhysicalReadPlan` 路由源 A → 目标 B 精确版本 + 原子切换/回滚，见[已封存的原件读取映射](../concepts/storage-migration-and-ops#已封存的原件读取映射) |
| 平台对象占用快照与六分类归属 | `storage_usage_snapshots`、`storage_usage_inventories`                        | `POST /api/v1/storage/usage-inventory` 每页 1,000 项，归入六大类写入 `category_totals`，API 见[平台对象占用盘点](/api/guides/storage-locations#平台对象占用盘点) |
| 对象增量与周期核对           | `storage_usage_mutations`、`storage_usage_schedules`                          | PUT/CompleteMultipart/DELETE 前登记幂等意图，保留两代盘点对账，周期 1–168h                   |
| 九用途 `schema2` 外部前缀    | `managed_s3_target`、各用途 `*_storage.py`                                    | `export` 用 `_yoao_managed/export/`，其余用 `_aap_managed/<purpose>/`，见[存储连接](../concepts/storage-connections) |
