---
title: 受控存储位置与迁移
audience: [dev, project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-21
---

# 受控存储位置

受控存储位置将 API / 指定 worker 已挂载的只读目录（或外部 S3 / SFTP / Agent）登记为受管位置；部署者配置允许根，超级管理员登记相对目录，无需重启服务。挂载配置见[生产部署](/ops/deploy/docker-compose#受控存储根目录)，S3/SFTP 凭据复用[连接器](./storage-connections)。

## 端点与权限

本页涵盖两组路由前缀：
- `/api/v1/storage-locations`：位置登记、九用途绑定切换、目录浏览、节点探测、故障关联、维护影响与访问维护。所有 GET 需 `datasets:read`，POST/PATCH 需 `datasets:write`；无权访问的位置返回 `404`，员工无目录浏览权。
- `/api/v1/storage`：平台桶占用快照、增量账目、对象迁移（清单 / 复制 / 维护窗口）及托管原件保留与准确版本回收。要求当前有效超级管理员与全权 API Key `*`。

| 方法 | `/api/v1/storage-locations` 路径 | 权限与行为 |
| --- | --- | --- |
| GET | `/roots` | 超管；返回配置的根句柄（不暴露绝对路径） |
| GET | `/bindings` | 超管；只读返回九个用途映射，不初始化也不探测对象存储 |
| GET | `/` | 超管看全部，项目管理员看 global 或获授权位置；支持 `agent_id`、`limit`（默认 100，≤200）、`cursor`、`include_total`（返回 `{items, next_cursor, has_more, total}`）；附 `health` 与 `source_usage` |
| POST | `/` / `/agent` | 超管；登记 filesystem 或已配对 Agent 只读位置，返回 `201` |
| GET | `/{id}` | 可见管理员；脱敏详情 |
| GET | `/{id}/source-summary` | 可见管理员；当前可见来源、逻辑规模 `usage` 与后台任务（独立分页） |
| POST / PATCH | `/{id}/change-preview` · `/{id}` | 超管；预览配置差异并签发 5 分钟 `impact_token` → 提交须带 `expected_revision` 与 `impact_token` |
| GET | `/{id}/directories` | 可见管理员；单层子目录分页 |
| GET | `/{id}/scan-nodes` | 可见管理员；只读返回位置可用在线扫描节点（筛选真实消费来源队列的 Worker，结合最近探测与 Agent `access_endpoint` 在线态），零源 I/O |
| POST / GET | `/{id}/probe` · `/{id}/probes` | 可见管理员；探测 API 或指定裸 Celery hostname / 读取节点证据（Agent 位置同样校验指定 Worker 探测状态） |

`StorageLocationListItem` 附带两项数据库聚合摘要（无源 I/O）与引用资格字段：
- `health`：`observed_node_count / current_success_count / current_failure_count / stale_node_count / latest / fresh_until / measured_at`（按节点最新记录 + 统一 DB 事务时间判定，无记录为未知）。
- `source_usage`：当前可见已采纳 head 逻辑规模，按位置去重，不跨位置相加。
- `reference_denial_code`：当该位置暂不满足原地引用前提时返回明确原因码（如 SFTP 未匹配 `STORAGE_SFTP_ROOTS` 返回 `sftp_root_not_qualified`），否则为 `null`。

## 用途映射与九用途新分配切换

`GET /bindings` 返回九个用途行，核心字段：`purpose / location_id / bucket / generation / state / location_config_revision / read_policy / write_policy / change_policy`。`state=configured` 仅表示映射符合配置合同，不代表在线或迁移完成。

### 通用切换契约

九种用途均提供统一三端点（仅超管；候选 GET 需 `datasets:read`，预览 / 确认需 `datasets:write`）：
- `GET /bindings/{purpose}/candidates`：已启用默认托管位置或已登记全局 S3，纯游标分页 `limit` 默认 20（≤200）、`cursor`、`include_total`（返回 `{items, next_cursor, has_more, total}`）。
- `POST /bindings/{purpose}/change-preview`：请求 `{expected_generation, target_location_id, target_config_revision}`，在 SQL 锁外执行真实存储探针，返回 `previous / target / history / capabilities / can_apply / measured_at / expires_at / impact_token`（5 分钟有效）。
- `PATCH /bindings/{purpose}`：提交同一请求体 + `impact_token`。按 `Connection → Location → Binding` 锁序复核操作者 / Key、代次、目标 / 连接修订、维护代次与影响摘要，成功递增 `generation` 并写 `storage_binding.update` 审计；过期 / 篡改 / 竞争返回 409 `storage_binding_preview_{expired,invalid,changed}`。

**共享不变量**：
- 仅**后续新分配**采用新目标；已有、在途及历史对象继续按各自保存地址 + 当前连接凭据读写，正常密钥轮换不改写历史引用。
- 目标限默认托管位置或已登记全局 S3，禁止客户端指定任意桶、路径或对象键；切换不迁移旧文件、不授予清理权限，且保留已引用位置的防删除 / 防重定向保护。

| 用途（`purpose`） | `change_policy` | 外部受控前缀 | 探针能力（`capabilities`） | 详细章节 |
| --- | --- | --- | --- | --- |
| `import` | `reviewed_import_switch` | `_aap_managed/import/` | `conditional_write / full_read / delete` + 桶版本控制与对象 / 版本列举 | [导入暂存用途切换](#导入暂存用途切换) |
| `avatars` | `reviewed_avatar_switch` | `_aap_managed/avatars/` | `conditional_write / full_read / delete`（且 `unlocated_users=0`） | [头像用途切换](#头像用途切换) |
| `bug-reports` | `reviewed_bug_attachment_switch` | `_aap_managed/bug-reports/` | `conditional_write / full_read / delete` | [报告附件用途切换](#报告附件用途切换) |
| `audit-archive` | `reviewed_audit_archive_switch` | `_aap_managed/audit-archive/` | `conditional_write / full_read / delete` | [审计归档用途切换](#审计归档用途切换) |
| `export` | `reviewed_export_switch` | `_yoao_managed/export/` | `conditional_write / full_read / delete / list / list_versions` | [导出用途切换](#导出用途切换) |
| `datasets` | `reviewed_dataset_switch` | `_aap_managed/datasets/` | 空 PUT + 非空条件 MPU + 完整读回 + 准确收尾 | [数据集原件用途切换](#数据集原件用途切换) |
| `media-cache` | `reviewed_media_cache_switch` | `_aap_managed/media-cache/` | `conditional_write / full_read / delete / list` | [媒体缓存用途切换](#媒体缓存用途切换) |
| `annotations` | `reviewed_annotations_switch` | `_aap_managed/annotations/` | `conditional_write / full_read / delete / empty_put / multipart` | [标注文件用途切换](#标注文件用途切换) |
| `training` | `reviewed_training_switch` | `_aap_managed/training/` | `write / multipart / full_read / list / delete` | [训练文件用途切换](#训练文件用途切换) |

### 导入暂存用途切换

- `history`：`lease_active / lease_cleanup_pending / lease_deleted / creation_staging / mask_uploads / mask_batches`。
- 目标桶须启用版本控制（预标临时输入需固定版本读删）。外部上传 / ML URL 按目标自身 endpoint 签名（不经全局代理），该端点须对调用方可达。不要求排空在途上传；直传与 Mask 暂存无新增远端 GC。

### 头像用途切换

- `history`：`pending / ready / retired` 及缺准确 owner 的 `unlocated_users`；`unlocated_users > 0` 时 `can_apply=false`，确认返回 409 `avatar_history_unlocated`（须让用户重传或选内置头像）。

### 报告附件用途切换

- `history`：仅统计已登记上传 `pending / ready / retired`，不扫描未知历史附件。公开 `storageKey` 保持 `bug-report-attachments/{owner_uuid}/{upload_uuid}.{ext}`。

### 审计归档用途切换

- `history`：`pending / ready`。物理键 `_aap_managed/audit-archive/{YYYY}/{MM}/{archive_uuid}.jsonl.gz`，公开列表保持 `{YYYY}/{MM}/{archive_uuid}.jsonl.gz`。不提供删除或搬迁；读取沿 HEAD / IfMatch / SHA / 解压核验。恢复顺序见[存储恢复](/ops/deploy/storage-recovery#审计归档用途切换的部署顺序)。

### 导出用途切换

- `history`：ZIP（`zip_pending / zip_ready / zip_retired`）与媒体包（`media_building / media_ready / media_retiring / media_deleted`）。配套 ZIP 继承媒体包位置。下载与七天期限见[用户指南](/user-guide/datasets/storage-connections#切换导出的新写入位置)，恢复限制见[恢复工具](/ops/deploy/storage-recovery#导出用途切换的部署顺序)。

### 数据集原件用途切换

- `history`：`asset_locations / creation_allocations / auxiliary_originals / retirements`（元数据计数，不代表在线）。完整对象键限 1000 字符 / 1024 UTF-8 字节；Task 独立原件归 `annotations` 用途。

### 媒体缓存用途切换

- `history`：`directory_previews / original_cache_entries / image_pyramid_outputs / video_derivative_outputs / thumbnail_outputs / legacy_thumbnails`（责任记录数，不可相加）。外部受控根 ≤436 UTF-8 字节，完整键 ≤1000 字符 / 1024 字节；不要求分段上传、空文件或版本化桶。旧 NULL / schema1 保留默认位置解释；新缩略图 / 派生走[同源短期能力 URL](./verified-content#媒体缓存短期读取)。

### 标注文件用途切换

- `history`：`task_originals / creation_allocations (owner_kind=task) / raster_mask_objects / comment_attachments / guide_assets`（不可相加）。新 schema2 固定十字段与完整物理 key，公开逻辑键不变；恢复顺序见[标注文件部署说明](/ops/deploy/storage-recovery#标注文件用途切换的部署顺序)。

### 训练文件用途切换

- `history`：`training_versions / training_runs / training_previews / sample_evaluations / active_learning_rounds / deletion_intents`（不可相加）。覆盖五类 owner（模型与 attempt 沿来源 owner）；旧 NULL 的五个 `storage-pin` 仍只在已登记 legacy A 核验。详见[训练文件合同](./training-datasets#训练文件的新分配位置)与[部署恢复边界](/ops/deploy/storage-recovery#训练文件用途切换的部署顺序)。

## 登记、配置预览与目录 / 探测

### 登记与配置变更预览

- 宿主机根由 `STORAGE_FILESYSTEM_ROOTS={"ceph":"/mnt/cephfs"}` 配置；创建仅提交 `name / root_handle / relative_path / scope (restricted|global) / use_user_ids`。只读，拒绝绝对路径、`..`、符号链接与跨子挂载；节点根身份变化返回 `root_identity_changed`。
- `PATCH /{id}` 允许改 `name / enabled / cache_policy / original_cache_quota_bytes / original_cache_ttl_seconds / scope / use_user_ids`（不可改根 / 基目录；S3/SFTP 的名称、范围、定位与密钥走连接器端点；平台固定位置不可改）。
- 修改前须调 `POST /{id}/change-preview`（纯 DB 读取，签发 5 分钟 `impact_token`），PATCH 携带相同候选、`expected_revision` 与 `impact_token`。冲突码（409）：`storage_change_preview_{expired,invalid,changed}`、`storage_location_revision_changed`。

### 目录分页与节点探测

- **Filesystem**：`GET /{id}/directories?path=...&limit=100`（≤200），每页最多遍历 5000 原始条目、循环预算 2s；游标 15 分钟有效，绑定位置 / 修订 / API 节点 / 路径摘要 / 目录快照，变化返回 `409`。`POST /{id}/probe` 传 `node_id`（`api` 或完整 Celery hostname，投递专属队列）与可选 `sample_file`；返回 `list/read/range=verified|unknown`，`write/delete/presign=unsupported`；API 等待 3s、远端 5s，证据 5 分钟过期。
- **S3**：`path`/`sample_file` 按相对 `base_prefix` 精确前缀匹配，仅返回 `CommonPrefixes`（cursor ≤12288 字符）。仅 `sample_file` 成功才返回 `read/conditional_read=verified`；严格客户端关闭代理、不跨目标重定向。
- **SFTP**：须匹配 `STORAGE_SFTP_ROOTS`；`base_path` 须为 `/`，目录清单上限 5000 项；仅信任部署指定主机公钥，支持 `list`/`read`，其余 `unsupported`。

### Agent 位置

`POST /agent` 复用 filesystem 创建字段并加 `agent_id`、`root_revision`（`root_handle` 1–64 位 `[A-Za-z0-9_-]`），须匹配当前配对身份报告。响应 `kind=agent`（附 `agent_id/site_id/root_revision`，无宿主机绝对路径）。探测记录标识为 `agent:<UUID>`，声明 Range 能力，图片单区间响应来自完整核验快照（见[严格图片读取](./verified-content#图片任务)）。配对与撤销见[站点 Agent 运维](/ops/deploy/site-agents)。

## 本地来源故障关联与来源摘要

- **`GET /{location_id}/faults`**：`state=active|recovered|all`（默认 `active`）、`limit`（1–100，默认 20）、`cursor`、`include_total`。返回 `items / next_cursor / has_more / total / counts.{active,recovered} / observation_only:true / rates?`。
  - `rates` 统计当日 UTC 零点至 `measured_at` 的 `original_read` 与 `preview_generate` 尝试（`success_count / failure_count / total_count / failure_rate`，总数为 0 时 rate 为 `null`），仅计实际严格回源与新发布预览。
  - 状态转换记 `storage.fault`（`opened/reopened`）与 `storage.fault.recovered` 审计，可用 `detail_key=fault_id` 或 `source_id` 查询；`category` 为 `root_unavailable / access_denied / source_changed / preview_failed`。仅同范围实际成功可恢复故障。
- **`GET /{location_id}/source-summary`**：返回 `items / next_cursor / has_more / total / dataset_count / usage / jobs:{items,next_cursor,has_more,total}`（来源与任务各自通过 `limit`/`cursor` 与 `jobs_limit`/`jobs_cursor` 独立游标分页，默认 20、≤200，共享 `include_total`）。
  - `usage`：`scope=visible_current_accepted_source_heads`、`deduplication_basis=location_frozen_address_and_object_version`；含 `reference_count / file_count / duplicate_reference_count / known_size_bytes / total_size_bytes / unknown_reference_count / conflict_file_count / incomparable_file_count / inactive_reference_count`。详见[来源规模计量](/dev/concepts/storage-connections#当前已采纳源索引规模)。
  - `diagnostics` 仅聚合当前页来源的 `DatasetReference`：`references.original_counts`、`preview_counts`（`ready/failed/unrecorded/not_requested/blocked`）及 `scan`/`preflight` 的 `recent` 与 `last_complete`。
  - 位置输出附 `allowed_actions`（`read/probe/browse/manage_location/manage_connection`）作前端提示，不替代服务端复查。

## 只读维护影响与位置访问维护

### 只读维护影响

`GET /storage-locations/{location_id}/maintenance-impact`（超管 + `datasets:read`，支持 filesystem、外连位置与已知默认托管位置；无源 I/O）在单条 SQL 快照内返回两类分离计数（`execution_permission=false`）：
- **来源关系计数**：`sources / enabled_sources / unregistered_sources`、`items / reference_items / datasets / projects / tasks / annotations`、`active_scans / active_registrations / enabled_schedules`、`ready_previews / failed_previews / preview_bytes`、`cache_entries / cache_bytes / active_cache_read_leases`、`active_input_leases / cleanup_input_leases`、`ready_lineage_versions / unfinished_lineage_versions`。
- **保存目标与绑定计数**（按 27 类持久 owner 统计）：`target_records`、九用途 `target_*`、`target_related_{datasets,projects,tasks}`、`target_{versions,runs}`、`current_bindings` 及**全平台** `unlocated_targets`（不进入单位置确认指纹）。

### 位置访问维护

仅支持外部逻辑位置（不修改位置 `enabled` 或 `config_revision`），须启用 `STORAGE_MAINTENANCE_PROTOCOL_ENABLED=true` 方可执行变更：
- `GET /{id}/maintenance`：状态（`active|draining|stopped`）、维护 `revision`、未收尾 `open_operations`（最多 50 条 + `has_more`）。
- `POST /{id}/maintenance-preview` → `POST /{id}/maintenance`：`operation=drain|stop|resume` + `expected_revision` + 5 分钟 `impact_token`。
  - `drain`：`active → draining`，拒绝新访问；`stop`：仅 `draining` 且 `open_operations=0` → `stopped`；`resume`：`draining/stopped → active`。
  - 未收尾记录无 TTL，取消 / 超时须等待真实线程与句柄结束，无强制清零接口。错误码：`storage_maintenance{,_changed,_busy,_unsettled,_protocol_unqualified}`、`storage_maintenance_preview_{invalid,expired,changed}`、`storage_operation_unsettled`。

## 完整原图缓存

- `effective_cache_policy = min(location.cache_policy, source.cache_policy)`（序：`none < preview < on_demand`，默认 `preview`）。超管可配 `original_cache_quota_bytes`（0–2^50，启用 `on_demand` 须 >0）与 `original_cache_ttl_seconds`（60–2,592,000，默认 86,400）。
- `GET /storage-locations/{id}/original-cache`：读取 `owned_original_cache_ledger` 账本（无源 / S3 I/O）。
- `POST /storage-locations/{id}/original-cache/cleanup`（`expected_revision`、`recorded_before=measured_at`、`limit` 1–100）：返回 `202`（`retired_count / skipped_leased_count / remaining_ready_count`），仅将未租用的已验证缓存标记待删，由后台周期任务物理删除。

## 平台对象占用盘点

以下端点位于 `/api/v1/storage`（超管 + 全权 API Key `*`；同权限适用于 ML overview 存储摘要与 `storage_usage` 作业）：

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/v1/storage/buckets` | 只读成功快照、分类 `breakdown`、`accounting`、`reconciliation` 与 `usage_schedule`（无 HEAD/LIST） |
| POST | `/api/v1/storage/usage-inventory` | `202 {job_id, reused}`；触发或复用活动盘点 |
| PUT | `/api/v1/storage/usage-schedule` | `{enabled, interval_hours=24}`（1–168 小时）；撤权或配置变化自动暂停 |
| POST | `/api/v1/async-jobs/{job_id}/cancel` | 合作式取消，保留已完成桶快照 |

- `items` 按 endpoint 唯一桶去重（含 `roles`、`object_count`、`total_size_bytes`、`status=unknown|ok|stale`）；超 24h 或最近失败为 `stale` 但保留旧值；全部桶均有成功值才计算 `total_*`，否则为 `null`。
- `breakdown.categories` 固定六类：`managed_original / preview_cache / training_version / temporary / other_platform / unclassified`（归属冲突入 `unclassified` 并计 `conflict_object_count`）；`scope=configured_platform_buckets_current_objects`、`includes_versions=false`、`is_estimate=true`。详见[桶布局与快照](/dev/reference/storage-buckets#平台对象占用快照)。

### 增量账目与周期对账

- `BucketsResponse.accounting` 返回 `confirmed_added_bytes / confirmed_removed_bytes / net_change_bytes / pending_operation_count / unknown_operation_count`（`scope=current_objects`、`coverage=partial`、`projected_total_bytes=null`），按 26 类已接入生产者（托管原件、四类媒体缓存、导出媒体 / ZIP、头像 / 报告 / 评论 / 指南 / Mask / 审计归档、训练 / 主动学习 / 评估 / 脱敏日志，及对应物理移除）逐调用提交意图并在完整版本 / HEAD / DeleteMarker 观测 + 原生资源收尾后确认当前内容净变化；信息不足保持 `unknown`，不补算未接入写入或历史版本释放。
- `reconciliation` 返回最近桶对账摘要（`status=no_baseline|partial`、`compared/uncertain/unexplained` 计数与字节）；未解释变化可能来自未接入生产者或外部写入，不授予清理许可。

### 配置源迁移清单任务

位于 `/api/v1/storage`（超管 + `*`；来源固定当前部署端点与九用途映射，禁止客户端指定地址 / 凭据）：

| 方法与路径 | 行为 |
| --- | --- |
| `POST /migration-inventories` | `202 {item, reused}`，请求 `{limits?, handling?, window_id?}`；输入冲突 `409` |
| `GET /migration-inventories?limit=20` | 纯游标分页历史（`cursor`、`include_total`）与报告状态 |
| `POST /migration-inventories/{job_id}/dispatch` | 仅重投 pending 的原 task ID |
| `GET /migration-inventories/{job_id}/report` | 认证下载封存 JSONL（上限 32 MiB，保留 30 天） |

- `limits` 默认 / 上限：`max_pages` 1000/100000、`max_entries` 10000/100000、`max_object_bytes` 256MiB/1GiB、`max_total_bytes` 2GiB/16GiB、`max_seconds` 600/3600、`read_timeout_seconds` 30/60、`page_size` 1000/1000。`handling` 对九用途取 `migrate|rebuild|retain`（缺省 `unreviewed`）。
- 作业 kind 为 `storage_migration_inventory`，`migration_ready` 固定为 `false`；仅观测不改绑定或复制对象。

### 初次复制计划与续跑

位于 `/api/v1/storage`（超管 + `*`；目标限已登记启用全局 S3，不修改用途绑定）：

| 方法与路径 | 行为 |
| --- | --- |
| `GET /migration-copy-targets?inventory_job_id=...` | 分页候选目标位置 |
| `POST /migration-copies` | `{inventory_job_id, target_location_id, handling, limits?}` → `202 {item, reused}`，封存基线计划（不 PUT） |
| `POST /migration-copies/{parent_id}/generations` | `{inventory_job_id}` → 从新清单创建唯一后继批次，父批次转只读 |
| `GET /migration-copies` · `/{copy_id}` · `/{copy_id}/failed-objects` | 列表、详情（含 `counts.{verified,pending,writing,uncertain,failed,skipped}` 与 `generation_summary`）、失败对象摘要（64 位 hex ID） |
| `POST /migration-copies/{copy_id}/attempts` | `operation=prepare\|run\|verify\|recover`、可选 `retry_failed` / `retry_object_ids`（≤1000）→ `202` |
| `POST /migration-copies/{copy_id}/dispatch` | 仅重投当前 pending 的原 task ID |
| `GET /migration-copies/{copy_id}/checkpoint` | 认证下载 SQLite 检查点（上限 256 MiB / 100,000 行，附 `X-Content-SHA256`） |

- `limits` 默认 / 上限：`max_object_bytes` 256MiB/1GiB、`max_{source,upload,verify}_bytes` 各 2GiB/16GiB、`max_objects` 10000/100000、`max_seconds` 1800/3600、`connect_timeout_seconds` 10/60、`read_timeout_seconds` 60/60。封存目录上限 64 MiB。
- `run` 跳过 `verified`/`failed`（除非显式 `retry_failed` 或 `retry_object_ids`）；`verify` 只读目标不 PUT；`recover` 沿原操作与 nonce 恢复 `writing`/`uncertain`。硬中断不按 TTL 接管；冲突码（409）：`copy_{successor_exists,generation_unchanged,not_prepared,active_conflict,execution_unsettled,source_changed,read_only}`。

### 迁移维护窗口

位于 `/api/v1/storage`（超管 + `*`，开启 / 停止须启用维护协议）：
- `GET /migration-windows` · `POST /migration-windows ({parent_copy_id})` · `GET /migration-windows/{window_id}` · `POST /migration-windows/{window_id}/transitions ({action: stop|close, expected_revision})`。
- 状态：`draining → stopped → closing → closed`。开启即将来源 Gate 置为 `draining`；`stop` 要求登记操作归零；存在非 `invalidated` 的本地最终核验绑定 `finalization` 时，`close` 返回 409 `finalization_active`。`source_quiescence_proven` 与 `migration_ready` 均固定为 `false`。
- 窗口内 `POST /migration-inventories` 携带 `window_id`，只能由该窗口固定父批次创建后继，来源客户端仅限只读操作。本地最终绑定与解除流程见[运维手册](/ops/deploy/storage-migration-inventory#绑定窗口并封存最终增量)。

## 托管原件保留、核验与准确版本回收

以下位于 `/api/v1/storage` 的全部接口均要求当前超级管理员及全权 API Key `*`，禁止客户端指定任意桶、键或 VersionId：

### 保留预演与策略设置

- **`GET /managed-original-reclamation?limit=50`**（`limit` 1–100，纯 Keyset 游标 `cursor`，返回 `items / next_cursor / has_more / counts`）：只读保留账本（`execution_permission=false`、`reclaimable_bytes=null`），按 `owner_type` 区分互斥身份：
  - `dataset_asset`：必填 `dataset_item_id`、`asset_id`，`auxiliary_original_id=null`。
  - `dataset_auxiliary`：必填 `auxiliary_original_id`，`dataset_item_id=asset_id=null`。
  - 项按同桶同键保守归组计算 `effective_retain_until / indefinite_retention / peer_assertions / declared_{backup,migration}_holds`，归类为 `protected | retained | blocked` 并列 `roots` 与 `blockers`。
- **`GET / POST / POST ...-preview` `/managed-original-retirements/{retirement_id}/retention`**：纯元数据操作（5 分钟 `impact_token`，`reason` 1–500 字符），支持三动作：
  - `set_retention`：显式 `retain_until`（`null` 无限期或晚于 DB 当前时间的带时区时间）。
  - `add_hold`：`hold_id`（UUID）、`hold_kind=backup|migration`、`reference_code`（`[A-Za-z0-9][A-Za-z0-9._:-]{0,99}`）。
  - `release_hold`：`hold_id`、`expected_hold_revision`（仅原始锚点可解除，1→2，不可逆）。
  - 锁序：`User → Key → 保守 locator 组锁 → 锚点 → hold`。

### 完整核验、准确版本回收与引用核对

- **完整核验**：`GET / POST /managed-original-retirements/{retirement_id}/verifications`（`202`，预算 5 GiB / 60s 条件 GET 核对完整 SHA 与大小），结果 `matched|missing|changed|unverifiable|failed|cancelled`，`execution_permission=false`。
- **准确版本回收**：`GET / POST /managed-original-retirements/{retirement_id}/reclaims`、`POST .../reclaim-preview`（`reason` 8–1000 字符，5 分钟 `impact_token`，`irreversible=true`）、`POST /managed-original-reclaims/{attempt_id}/redispatch`。仅允许已退役、条件创建并完整核验、非 `null` 版本的 Dataset 托管原件，在全部同键期限到期、零保护引用与 hold、访问排空后执行：完整读 SHA（≤5 GiB / 256 KiB 分块 / 60s）→ 提交删除 intent → 仅删该准确 VersionId → 确认缺失。可能已发 DELETE 后保留 tombstone，取消须等真实收尾。
- **引用核对**：`GET / POST /managed-original-reference-reconciliation`（另由 Beat 每日调度），只重查 DB 支持的引用与策略，不访问 S3 或自动删除。

## 上传头像的固定位置

- `POST /api/v1/auth/me/avatar` 在写入前保存独立归属与内容摘要；上传期间撤权 `403`、并发修改 `409`。`PATCH`/`DELETE` 选内置或默认头像同事务退休旧对象，后台沿保存位置异步清理。
- `GET /api/v1/avatars/{token}` 匿名读取 WebP（带 ETag / 304），仅 `ready` 且完整字节核验通过的独立记录可读（即使命中 ETag 仍核验完整字节）；未知 / `pending` / `retired` 或缺归属记录的历史 token 返回 `404`，不回退当前桶。
