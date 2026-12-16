---
title: 原件验证读取、缓存与保留回收架构
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-16
---

# 原件验证读取、缓存与保留回收架构

本页说明统一原件严格读取（`OriginalSource` / `managed_original_reader`）、认证通用下载与原生视频分片舞台、按需原图缓存、条件创建与直传隔离、消费方固定存储归属（`SavedTarget` / `storage_ref`）以及托管原件保留、核验与准确版本回收架构。

关联文档：[存储位置、连接器与用途绑定](./storage-connections) · [数据集、目录来源与增量同步](./dataset-sources-and-sync) · [对象存储迁移、站点 Agent 与容量观测](./storage-migration-and-ops) · [用户指南 · 生命周期与保留回收](/user-guide/datasets/lifecycle-and-retention)。

## 统一原件解析与严格读取（`OriginalSource`）

- **独立原件与严格 Reader**：`DatasetItem` 托管原件由 `DatasetAsset`/`DatasetAssetLocation` 承载；独立 Task 直传由 `TaskOriginal`（迁移 `0231`）保存当前 `annotations` 位置、SHA/大小与回执（无业务外键；历史点云可能经 `primary_lidar` 关联 Item）。普通 API/worker 通过 `yoao_assets_v1` 具名能力读取与发布（不读私表或连接密文）。
- **`managed_original_reader`**：建立独立客户端，HEAD 取条件 → 验证错误 `If-Match` 拒绝 → 完整读取校验 SHA/大小/EOF 与末次 HEAD → 真实关闭 Body 与客户端（不传历史写入 `VersionId`；关闭不明保留未收尾 Permit）。业务行锁不跨物理读取，读取前后与响应前重核权限、原凭证、关系与 Gate 修订。
- **各业务读取预算**：
  - 严格图片内容入口：`256 MiB` 单进程预算、4 槽；
  - 样本评估（`sample_evaluation_originals`）与主动学习（`active_learning_originals`）：单图 `16 MiB`、2 槽（评估另检 1,600 万像素/单帧/EXIF）；
  - 点云质检（`point_cloud_quality.originals`，`original_contract=1`）：单 PCD `256 MiB`、2 槽（复制 `120s` / 传输 `30s` / 解析 `30s`）；
  - 认证通用二进制下载（`/api/v1/files/tasks/{id}/original-identity` + 下载，前端 `apps/web/src/api/originals.ts`）：单文件 `512 MiB`、2 槽（总暂存 `1 GiB`，复制/响应各 `120s`；不支持 Range/HEAD/304，超限 `413`；仅 `429 snapshot_capacity_exceeded` / `409 content_busy` 有限重试；图片预取限 2 份 / `64 MiB`）。
- **原生视频分片舞台（`original_playback`，[ADR-0107](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0107-scoped-native-video-stages.md)）**：Bearer 准备完整核验托管视频并建立进程内匿名 stage 与短租约，能力秘密仅走精确路径 `HttpOnly/SameSite=Strict` Cookie（配合 Fetch Metadata 拒跨站/异源请求），`os.pread` 独立偏移交付 `200/206/HEAD`。限额：单 stage `5 GiB`、2 stage、8 并发响应、每 stage 32 租约；准备 `900s` / 传输 `30s` / 响应 `120s` / 租约 `300s` / stage 上限 `3600s`（仅限单 Uvicorn 实例，重启后 `410` 需重准备）。视频清单与衍生校验对 `DatasetItem` 持 `FOR SHARE`（最多等 `1s`，超时返 `storage_original_busy`）。

## 完整原图缓存的资源归属

`services/original_cache.py` 与 `original_cache_entries`（迁移 `0213`，无业务级联外键）管理按需完整原图副本：

- **准入与配额**：有效策略取来源与位置的较小值（`none < preview < on_demand`），仅当两者均 `on_demand` 且超管配置了正额度时启用（默认额度为 `0`）。缓存命中仅替代物理可达性，仍复核当前权限、原凭证、启用与接受修订。
- **发布、淘汰与清理**：上传前独立提交预约（上传中/就绪/待删均占额度），额度满时最多淘汰 8 代未读缓存；PUT 后回读校验 SHA/大小发布 `original_cache` locator。读租约 `60s`、默认 TTL `1 天`（从预约固定），`cleanup` 队列每分钟核对清理（不确定写入保留 7 天重扫窗口）。新对象逻辑后缀 `original-cache/v1/<Asset>/<SHA>/<Entry UUID>/payload`。位置清理每次封存最多 `100` 代非活跃缓存。

## 托管原件条件创建与直传隔离

`managed_original_creation`（迁移 `0219`/`0230`，区分 `dataset`/`task` 作用域）是新直传、ZIP、连接复制与目录 `managed_copy` 的唯一创建 owner：

- **直传隔离**：`init` 仅向 `import` 桶保留区 `dataset-uploads/{item_id}/source` 签 PUT（禁止向最终命名空间签客户端 PUT）；`complete` 完整读取冻结源 SHA/大小/ETag/`VersionId`，对 `≤5 GiB` 暂存对象执行单 part `UploadPartCopy`（缺源版本回显时中止 MPU 并流式重读重传）并以 `IfNoneMatch=*` 完成 MPU（空对象走条件 PUT），禁用 `CopyObject` 封存。
- **分片暂存**与整文件复用同一预约。服务端签发的续传凭据绑定账号、数据集、条目、发布身份、存储目标、大小和分片摘要。以 S3 列出的分片大小和 SHA-256 校验和判断缺片。合并采用条件创建，响应丢失时按操作标记、长度和组合校验和复核结果。
- **部署要求**包括支持 SHA-256 分片校验和与条件合并的 S3 兼容存储。API 身份需要在上述暂存前缀读取、写入、列出分片及中止未完成上传的权限。跨域部署需允许 PUT 和 `x-amz-checksum-sha256` 请求头。为暂存前缀配置未完成分片的生命周期清理，保留期覆盖预期续传窗口。
- **并发控制**在借用第一条数据库连接前限制每进程最多 10 个上传与扫描请求。同数据集直传短事务按事务级建议锁排队，整文件复制与回读在事务外执行，最终以授权、生命周期、发布身份与去重复核结果入库。独立 Source 的外层事务为原件记账保留一条连接，独立提交要求池上限至少为 2。已登记存储的并行上传数为每进程最多 4 个，受池上限和共享暂存字节额度限制。
- **严控回读与未知状态**：SDK 每步单次尝试，成功回执先持久化再按真实 `VersionId`/ETag 条件回读校验 SHA/大小；写入/关闭不确定保留 `unknown` 与未收尾 Permit，禁止凭 TTL、HEAD 404 或同 SHA 推断已创建。

## 消费方固定存储归属（SavedTarget）

所有平台持久/临时对象在分配事务固定 `storage_ref`（`schema2` 含 `location_id`/`config_revision`/`binding_generation`/`endpoint_url`/`bucket`/`object_key`/`storage_identity`/`key_prefix`），与当前用途绑定解耦：

- **数据集与 NuScenes 辅助原件（迁移 `0235`/`0251`）**：`DatasetAssetLocation`（`_aap_managed/datasets/`）与 `DatasetAuxiliaryOriginal`（`__aap_auxiliary_originals__/{dataset}/{creation}/payload`）。
- **标注用途四家族（迁移 `0227–0231`/`0253`，`_aap_managed/annotations/` 总长 ≤896 字符/920 UTF-8 字节）**：
  1. `TaskOriginal`：`__aap_task_originals__/<Task>/<Creation>/payload`；
  2. `RasterMaskObject` / `RasterMaskPublication`：未选独立 Mask owner 时物理落 `raster-masks/objects/{uuid}.json[.gz]`（24h 两阶段回收）；选定 owner 时仅走逻辑键 `raster-masks/sha256/...json[.gz]`；
  3. `GuideAssetUpload` / `ProjectGuideAsset`：`projects/{project}/guide/{upload}`（`1 B–5 MiB`，SVG 用 base64 data URL，无引用后 `purge_guide_assets` 两阶段清理）；
  4. `CommentAttachmentUpload`：`comment-attachments/{annotation}/{upload}`（上限 `20 MiB`，固定 90 天期限 + 软删 7 天宽限）。
- **头像、报告附件与审计归档（迁移 `0223`/`0225–0226`/`0243`/`0245`/`0247`）**：`AvatarUpload`（`_aap_managed/avatars/`，WebP + `VersionId`）、`BugAttachmentUpload`（`_aap_managed/bug-reports/...`，单上传 180 天期限）、`AuditArchiveOutput`（`_aap_managed/audit-archive/{YYYY}/{MM}/{uuid}.jsonl.gz`）。
- **导出 ZIP 与独立媒体（迁移 `0211`/`0224`/`0234`/`0236–0237`/`0248`）**：`ExportOutput` 与 `ExportMediaBundle` 共享保存目标（`_yoao_managed/export/`）、首次 `168h`（7 天）期限与单次 `3600s` claim；引用导出由 `services/exporting/reference_media.py` 冻结授权并用 job 隔离 cache key（禁缓存命中）；点云导出用 2 槽 admission 覆盖 KITTI/Point Mask/多相机 COCO/NuScenes；视频异步导出使用 `schema4`（单件 `5 GiB`、最多 `1,000` Task、唯一原件 `20 GiB`）并在 stage FD 上运行 `ffprobe -count_frames` 写入 `metadata_receipt`。

#### 图片冻结输入与交付

异步图片导出使用独立输入合同与 `image_media` 私有证明，复用 `ExportMediaBundle` 物理复制与生命周期；HTTP 先 SQL 计量并冻结范围、Task、canonical 原件与标注，Worker 仅从冻结视图序列化并在最终短锁复核父范围。

- **媒体缓存与同源交付（迁移 `0232–0233`/`0252`）**：`media_cache_storage`（`_aap_managed/media-cache/`）覆盖 `OriginalCacheEntry`、`ThumbnailOutput`、`ImagePyramidOutput`、`VideoDerivativeOutput`；同源短期 HMAC 能力 URL 支持 `GET/HEAD`/单 Range/`If-Range`，每进程限 4 路传输 + 64 异步等待（最长 `30s`）。
- **训练用途五家族（迁移 `0220–0222`/`0254`）**：数据版本、实验、预览、样本评估、主动学习各持独立 `storage_ref`（`_aap_managed/training/`），`TrainingStorageDeletion` 承接 Version/Run 删除（详见[训练版本 API](/api/guides/training-datasets#固定存储归属与历史版本核验)）。

### 导入暂存与预测临时输入回收（迁移 0212、0238–0241、0250）

`import` 新分配（`_aap_managed/import/`）覆盖 `PredictionInputLease`、`ManagedOriginalCreation.staging_ref` 与 `MaskFormatUpload`：预标注帧/ROI 在上传前提交 `prediction_input_leases`（`prediction-inputs/<attempt UUID>/`），结束后主动清理或由 `cleanup` worker 按保存位置与 `VersionId` 恢复（详见[crop 投递通用化](./prediction-pipeline#crop-投递通用化)）。

## 托管原件保留证据、核验与准确版本回收

### 托管原件移除后的保留证据

迁移 `0216` `managed_original_retirements` 在 Dataset/Item 逻辑删除同事务、级联前捕获历史 ID、内部 locator、内容证据与配置身份（无业务外键，默认 `policy_revision=1`、`retain_until=null` 无限期保护；全局预演返 `execution_permission=false`）。

### 显式策略与声明保留要求

迁移 `0217` 支持按 `policy_revision` CAS 设置 `retain_until` 并以 `managed_original_retention_holds`（`RESTRICT` 锚定）登记人工保留要求。同 `bucket/object_key` 全部记录保守归组（任一 `null` 期限或活动 hold 保护整组）；超管须经 5 分钟预览令牌确认，写锁序 `User → Key → bucket/key advisory → 锚点 → hold`。

### 已登记原件的完整内容观测

迁移 `0218` 核验任务以 `RESTRICT` 锚定退休记录，仅对已知身份、有可信历史 SHA 且 `≤5 GiB` 的原件流式核验（`256 KiB` 分块、`60s` 协作截止、单次 SDK 尝试）：HEAD → 条件 GET（`VersionId/IfMatch`）比对 SHA/大小 → 末次无版本 HEAD；锁序 `User → Key → Retirement → Verification → AsyncJob`（I/O 在事务外并持 `storage_access` Permit）。

### 准确版本回收与引用栅栏

迁移 `0260` `ManagedOriginalReclaimAttempt` / `ManagedOriginalReclaimClaim` 按 `bucket/key` 保守互斥（发出 DELETE 前提交认领，可能删除后永久留 tombstone）：

- **双向引用栅栏**：引用发布持业务锁后取同组共享事务栅栏并查 claim；回收持组独占锁并以 MVCC 重查全部训练/主动学习/TaskOriginal/DatasetReference/ScanEntry 引用（未知历史一律阻断）。Assets owner 在内部组合 Learning/Labeling/Jobs 事实，普通登录不可直扫账本。
- **执行门槛**：仅支持永久分配、已验证结清且保存非 `null` 准确创建 `VersionId` 的退役 Dataset 托管原件，要求对应物理桶全部逻辑位置 Gate 处于 `stopped` 且在途 Operation 归零；完整读 SHA/大小 → 重查权限/策略/引用/Gate 并提交 intent → 仅删除准确 `VersionId` 并确认缺失（不推断整桶独占，不自动回收无版本旧对象）。
