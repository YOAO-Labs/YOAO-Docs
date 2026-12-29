---
title: 存储位置、连接器与用途绑定
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 存储位置、连接器与用途绑定

平台将外部数据源接入、受控位置注册与九用途目标分配显式分层：

- **存储连接器（`StorageConnection`）**：管理外部 S3/RustFS/MinIO/OSS 与 SFTP 凭据（Fernet 加密）、SSRF 白名单、条件修订（`expected_revision`）与探测。
- **受控存储位置（`StorageLocation`）**：统一表达平台默认位置、受控本地目录（`filesystem`）、外部对象存储（`s3`）、只读 SFTP（`sftp`）与只读站点 Agent（`agent`），维护授权、节点探测与维护门禁（Gate）。
- **九用途绑定与保存目标隔离（`StorageBinding` & `SavedTarget`）**：新分配目标与历史已保存对象的物理引用（`storage_ref`）解耦；切换用途绑定仅影响新分配，不搬迁历史对象。

关联文档：[数据集、目录来源与增量同步](./dataset-sources-and-sync) · [原件验证读取、缓存与保留回收](./original-access-and-retention) · [对象存储迁移、站点 Agent 与容量观测](./storage-migration-and-ops) · [连接器安全](/dev/reference/connector-security) · [API · 连接器](/api/guides/storage-connections) · [API · 存储位置](/api/guides/storage-locations)。

## 代码入口

| 关注点 | 位置 |
| :--- | :--- |
| 路由 | `api/v1/{storage_connections,storage_locations,storage_maintenance,storage,datasets,dataset_sources,dataset_lifecycle,dataset_views,dataset_quality*,dataset_reference_replicas,originals,original_playback,storage_reclamation,storage_migration_*,site_agents,site_agent_transport}.py` |
| ORM 模型 | `db/models/{storage_connection,dataset_asset,storage_maintenance,dataset,dataset_source,original_cache,managed_original_*,storage_migration_*,storage_usage,site_agent}.py` |
| 连接与安全 | `services/{storage_connection,connector_guard,storage_presigning}.py`、`core/crypto.py`、`services/assets_connections.py`、`apps/storage-gateway/src/yoao_storage_gateway/{connections_workflow.py,connectors/}` |
| 位置、维护与用途 | `services/{storage_location*,dataset_binding_change,storage_access,storage_maintenance*}.py` |
| 来源、原件、迁移与 Agent | `services/{dataset*,original_*,managed_original_*,storage_migration_*,site_agents,agent_*,storage_usage*,storage_observation_rates}.py`、`packages/site-storage`、`apps/storage-agent` |
| 数据库迁移 | 全部历史存储迁移已归并入 `alembic/versions/0001_baseline.py`（当前后续增量迁移见 `0002`–`0004`；迁移规范见[新增数据库迁移](../how-to/add-migration)） |

## 访问端点与签名

`storage_presigning` 在 `before-sign.s3` 阶段按调用方显式指定的 `audience` 选择端点（不在签名后改 Host，跨 origin 仅允许 path-style 桶地址）：

- `internal`：已核对归属的客户端端点。
- `ml`：内部协议 + `ML_BACKEND_STORAGE_HOST`（为空退回内部端点，不继承浏览器公网地址）。
- `browser`：绝对 `S3_PUBLIC_URL` 用公共 origin 签名；相对 `/minio` 用内部端点签名并仅返回代理路径（见[部署签名契约](/ops/deploy/docker-compose#对象存储访问与签名契约)）。

## 存储连接器、作用域与加密

`storage_connections` 核心字段：`kind`（`s3` / `sftp`）、`config`（非密钥 JSONB，严格白名单校验）、`secret_enc`（Fernet 密文，**永不落明文或回传响应**，对外仅报 `secret_set: bool`）、`scope`（`global` / `owner`，历史 `project_id` 已弃用）、`revision`、`created_by`。

```text
S3   config: { endpoint, bucket, region?, base_prefix?, use_ssl? }   # endpoint 禁止内嵌 user:pass
     secret: { access_key, secret_key }
SFTP config: { host, username, port?, base_path?, auth_type }        # password 与 private_key 严格互斥
     secret: { password } | { private_key, passphrase? }
```

- **作用域与权限**：`owner` 可由 `project_admin`/`super_admin` 创建并管理；`global` 仅 `super_admin` 可建/改/删，`project_admin` 只读。配置列表/详情需管理角色（API Key 另需 `datasets:read`）；创建者降级后不可读配置列表但仍保留 owner 连接器管理权。六项连接管理操作经 Assets Source 工作流提交 `storage_connection_operations` 不可变回执（支持 UUID 幂等键）。
- **Fernet 加密**：本地用 `CONNECTOR_ENCRYPTION_KEY`，独立 Source 用 `ASSETS_SOURCE_CONNECTOR_ENCRYPTION_KEY`（须一致且与 JWT `SECRET_KEY` 隔离；缺 key 时加解密返 `503`）。生成命令：`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`。
- **审计**：写操作与测试记 `storage_connection.{create,update,delete,test}` 与 `connector.allowlist_update`（`update` 仅记 `secret_rotated` 与新 `revision`）。

## SSRF 防护与主机白名单

创建、修改 config、测试与导入均执行 `connectors.host_guard.assert_host_allowed`（改名/空补丁/仅轮换密钥不出网）：

1. **空白名单 = 全拒**。
2. **HARD_BLOCK 优先**：解析结果含 loopback / link-local（如 `169.254.169.254`）/ multicast / unspecified / reserved 一律无条件拒绝。
3. **白名单匹配**：支持 CIDR、单 IP、精确域名与 `.suffix` 后缀域名（域名解析结果须为公网 IP）。

白名单存于 `system_settings.connector_host_allowlist`（本地默认 `CONNECTOR_HOST_ALLOWLIST`，独立 Source 用 JSON 数组 `ASSETS_SOURCE_CONNECTOR_HOST_ALLOWLIST`；`PUT/DELETE /storage-connections/allowlist` 管理覆盖，显式空数组为 deny-all）。`CONNECTOR_DEPLOYMENT_SFTP_HOST` 仅提供非敏感地址快捷预设，不自动入白名单或探测。

## 连接器导入链路

`POST /datasets/{id}/import-from-connection` 返回 `202` + `job_id`（[ADR-0100](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0100-durable-connector-import.md)）：

```mermaid
flowchart TD
    Request["API：认证、范围、主机和路径检查"] --> Accept["原子接受：Assets、Jobs、Audit"]
    Accept --> Worker["独立进程领取租约"]
    Worker --> Manifest["持久保存预算内源清单"]
    Manifest --> Copy["条件读取与不可变路径复制"]
    Copy --> Commit["原子登记：素材、Labeling、游标、计数"]
    Commit --> Outbox["持久媒体与通知 outbox"]
    Outbox --> Relay["API maintenance relay"]
    Relay --> Media["既有媒体与通知执行方"]
```

- 参数：`source_path`（相对 `base_prefix`/`base_path`，沙箱防 `..` 逃逸）、`recursive`、`include_globs`（`fnmatch`）。
- 预算护栏：`DATASET_IMPORT_MAX_FILES`（默认 `50,000`）与 `DATASET_IMPORT_MAX_TOTAL_BYTES`（默认 `200 GiB`），受理时固定预算与连接器版本。
- 独立执行进程不导入 API/ORM/Celery/Redis，租约到期可按已提交游标断点续跑；取消保留已提交部分，迟到旧租约拒绝写入；S3 走 ETag 条件读，SFTP 校验固定主机公钥。

## 受控目录与节点探测

- `STORAGE_FILESYSTEM_ROOTS` 映射句柄到绝对根（公开 API 不暴露根路径/指纹）；`services/filesystem_storage.py` 委托 `packages/site-storage`（经 `yoao_native` 覆盖 Linux `openat2(BENEATH | NO_SYMLINKS | NO_XDEV)`、macOS `openat` + `O_NOFOLLOW` 与 Windows `NtCreateFile`，无普通 `open` fallback），按节点固定路径摘要与 `dev/inode`。个人桌面版另支持动态宿主目录授权与持久化 `root_revision`（D1d）。
- API 与 Worker 各自加载映射，经 `worker_direct` 指定节点探测（本地等 `3s`、远端等 `5s`，证据有效 `5m`）；只读 `GET /storage-locations/{id}/scan-nodes` 仅筛选实际消费来源扫描队列的在线 Worker 并聚合探测与 Agent 在线状态，支持前端单节点静默绑定。
- `GET /storage-locations` 纯数据库批量组装状态、有效节点探测、`reference_denial_code`（如 SFTP 未获资格时返回 `sftp_root_not_qualified`）与 `storage_source_usage.read_usage_page` 索引规模（零物理 I/O）。`StorageConnectionOut` 直接回传关联 `location_id`。连接编辑按 `connection → location` 加锁，实际配置变更或凭据轮换递增位置 `config_revision` 使旧探测失效；有引用时拒绝改向或删除（[ADR-0092](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0092-controlled-storage-registry.md)、[ADR-0220](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0220-multimodal-dataset-source-intake-and-execution-ownership.md)）。

## 九用途绑定与保存目标隔离

封闭 `managed_s3_target` 仅接受九种平台用途，新分配按 `Connection → Location → Binding` 锁序写入 `storage_ref`（`schema2` 含 `location_id`、`config_revision`、`binding_generation`、`endpoint_url`、`bucket`、物理键/前缀与 `storage_identity`）；后续读取/删除只沿保存目标定位、动态读凭据，切换用途仅推进 `binding_generation`（经无锁真实探针 + 5 分钟预览令牌确认），不搬迁历史对象：

| 用途（`purpose`） | 默认桶配置 | 切换契约 | 保存目标（`storage_ref`）隔离语义 |
| :--- | :--- | :--- | :--- |
| `avatars` | `S3_AVATARS_BUCKET` | `reviewed_avatar_switch` | `AvatarUpload`（`_aap_managed/avatars/`）+ `VersionId` 回执 |
| `bug_reports` | `S3_BUG_REPORTS_BUCKET` | `reviewed_bug_attachment_switch` | `BugAttachmentUpload`（`_aap_managed/bug-reports/`，180 天期限） |
| `audit_archive` | `S3_AUDIT_ARCHIVE_BUCKET` | `reviewed_audit_archive_switch` | `AuditArchiveOutput`（`_aap_managed/audit-archive/`） |
| `export` | `S3_EXPORT_BUCKET` | `reviewed_export_switch` | `ExportOutput` / `ExportMediaBundle`（`_yoao_managed/export/`，7 天期限） |
| `import` | `S3_IMPORT_BUCKET` | `reviewed_import_switch` | `PredictionInputLease`、`ManagedOriginalCreation.staging_ref`、`MaskFormatUpload` |
| `datasets` | `S3_DATASETS_BUCKET` | `reviewed_dataset_switch` | `ManagedOriginalCreation` 唯一写入、`DatasetAssetLocation` / `DatasetAuxiliaryOriginal` |
| `media_cache` | `S3_MEDIA_CACHE_BUCKET` | `reviewed_media_cache_switch` | `OriginalCacheEntry`、`ThumbnailOutput`、`ImagePyramidOutput`、`VideoDerivativeOutput` |
| `annotations` | `S3_BUCKET` | `reviewed_annotations_switch` | `TaskOriginal`、`RasterMaskObject`、`CommentAttachmentUpload`、`GuideAssetUpload` |
| `training` | `S3_TRAINING_BUCKET` | `reviewed_training_switch` | 数据版本、实验、预览、样本评估、主动学习五类 owner 独立前缀 |

详见[消费方固定存储归属](./original-access-and-retention#消费方固定存储归属-savedtarget)。

## 位置维护影响与访问维护协议

- **维护影响盘点（`storage_maintenance_impact` / `storage_maintenance_targets` / `storage_location_change`）**：单 SQL 聚合来源关系、27 家族保存目标与当前九用途绑定（`execution_permission=false`），计算有序 SHA-256 关系指纹并签发 5 分钟 HS256 预览令牌；位置 PATCH 或维护切换在 `User → Key → [Connection →] Location → Gate` 锁下重算并比对指纹。
- **位置访问维护 Gate（迁移 `0215`、`bo0494` `yoao_assets_storage_v1`）**：Gate 初始 `active/1`（无 Location 外键，存在未收尾 receipt 时禁止删 Gate）。每次源访问在独立短事务持 Gate `SHARE` 登记 receipt 再执行有界 I/O，真实句柄关闭后独立删除 receipt；业务发布持 Gate `SHARE NOWAIT` 复核修订。开始维护拒绝新准入，确认停止须预览与提交两次零未收尾记录；升级先应用 `0215` 并刷新全部消费进程后再开启 `STORAGE_MAINTENANCE_PROTOCOL_ENABLED`。

## 跨域架构锚点与延伸索引

以下主题已拆分至对应专题页，保留锚点兼容既有引用：

## 内容身份与兼容回填

`DatasetItem` 关联不可变 `DatasetAsset`（SHA-256 + 大小）与 `DatasetAssetLocation`，新上传落 `_objects/<upload UUID>/`，旧数据用 `scripts/backfill_dataset_assets.py` 校验/回填。详见[数据集、目录来源与增量同步 · 内容身份与兼容回填](./dataset-sources-and-sync#内容身份与兼容回填)。

### 显式补算旧托管原件

`scripts/verify_legacy_dataset_assets.py`（`--preview` / `--apply-plan`）为旧 `unverified` 托管原件建立当前 SHA-256 基线。详见[显式补算旧托管原件](./dataset-sources-and-sync#显式补算旧托管原件)。

### 同摘要观测重新核验

完整预检 `observation_changed` 可显式接纳为同 `Item/Asset` 新修订，继承 `owns_item` 不改业务身份。详见[同摘要观测重新核验](./dataset-sources-and-sync#同摘要观测重新核验)。

### 显式定位迁移

同来源 `not_seen → added` 同 SHA 配对经人工确认建立跨路径 `DatasetSourceRevision` 并由 `acceptance_order` 追踪最新路径。详见[显式定位迁移](./dataset-sources-and-sync#显式定位迁移)。

## 位置内的来源诊断

<span id="当前已采纳源索引规模" aria-hidden="true"></span>

`storage_source_summary` / `diagnostics` / `usage` 在单语句快照内按位置聚合六态可用性、扫描/预检轮次与去重索引规模（零物理 I/O）。详见[位置来源诊断与已采纳源索引规模](./dataset-sources-and-sync#位置来源诊断与已采纳源索引规模)。

## 托管原件移除后的保留证据

迁移 `0216` `managed_original_retirements` 在删除同事务捕获定位与内容证据（默认 `retain_until=null` 无限保护）。详见[托管原件移除后的保留证据](./original-access-and-retention#托管原件移除后的保留证据)。

### 显式策略与声明保留要求

迁移 `0217` 按同 `bucket/object_key` 组归并保留期限与声明保留要求（`managed_original_retention_holds`）。详见[显式策略与声明保留要求](./original-access-and-retention#显式策略与声明保留要求)。

### 已登记原件的完整内容观测

迁移 `0218` 流式核验退役原件（上限 `5 GiB` / `60s`）。详见[已登记原件的完整内容观测](./original-access-and-retention#已登记原件的完整内容观测)。

### 准确版本回收与引用栅栏

迁移 `0260` 仅对保存非 `null` 准确创建版本的退役原件在引用栅栏保护下执行指定版本删除。详见[准确版本回收与引用栅栏](./original-access-and-retention#准确版本回收与引用栅栏)。

### 原图与预览的窗口观测率

迁移 `0261` `StorageObservationBucket` 按 UTC 日/位置/来源累加回源与预览成功/失败次数。详见[原图与预览的窗口观测率](./storage-migration-and-ops#原图与预览的窗口观测率)。

### 已封存的原件读取映射

迁移 `0263` `StorageMigrationReadPublication` 将已封存逻辑源 A 映射至目标 B 准确版本（`PhysicalReadPlan`）。详见[已封存的原件读取映射](./storage-migration-and-ops#已封存的原件读取映射)。

### 原生源端写入封闭

`scripts/storage_source_fence.py` 通过私有 Journal 与固定拓扑拒写入口封闭源端写入。详见[原生源端写入封闭](./storage-migration-and-ops#原生源端写入封闭)。

### 最终清单与复制封存

本地运维命令将原生 Journal claim 与迁移 `0262` 终态核验绑定，核验 baseline + 全部 delta。详见[最终清单与复制封存](./storage-migration-and-ops#最终清单与复制封存)。

### 完整原图缓存的资源归属

迁移 `0213` `original_cache_entries` 管理按需原图副本、`60s` 读租约与跨位置 GC 保护。详见[完整原图缓存的资源归属](./original-access-and-retention#完整原图缓存的资源归属)。

### 图片冻结输入与交付

异步图片/视频导出通过 `ExportMediaBundle` 冻结输入与固定 `168h` 交付期限。详见[图片冻结输入与交付](./original-access-and-retention#图片冻结输入与交付)。

## 持久 RLE 的独立归属与发布保护

由 `ASSETS_MASK_CONTENT_URL`（清理用 `ASSETS_MASK_CLEANUP_URL`）显式选择字节归属（切换不迁移历史也不双写）：

- **未选择 owner**：API 保存归属生效，逻辑引用 `raster-masks/sha256/...json[.gz]` 映射至物理 `raster-masks/objects/{uuid}.json[.gz]`，由 `RasterMaskObject`/`RasterMaskPublication` 与 `purge_unreferenced_raster_masks` 保护回收。
- **选择 owner**：仅经该 owner 在可移植逻辑键 `raster-masks/sha256/...json[.gz]` 存取，操作员通过 `mask-gc` profile 预览和回收历史 SHA 对象。

部署见[核心模块边界与按需部署](./module-deployment)，协议见[Mask 字节接口](/api/guides/mask-content)。
