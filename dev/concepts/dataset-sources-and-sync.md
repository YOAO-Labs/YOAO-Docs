---
title: 数据集、目录来源与增量同步架构
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-21
---

# 数据集、目录来源与增量同步架构

本页说明数据集内容身份（`DatasetItem`/`DatasetAsset`/`DatasetAssetLocation`/`DatasetReference`）、受控本地目录与 S3/SFTP 持续引用、可恢复扫描与批量登记、增量同步与修订、数据集工作台聚合，以及图片质量检测与批量复核架构。

关联文档：[存储位置、连接器与用途绑定](./storage-connections) · [原件验证读取、缓存与保留回收](./original-access-and-retention) · [对象存储迁移、站点 Agent 与容量观测](./storage-migration-and-ops) · [用户指南 · 数据集](/user-guide/datasets/)。

## 内容身份与兼容回填

每个 `DatasetItem` 关联不可变 `DatasetAsset`（SHA-256 + 大小，数据库拒改）与 `DatasetAssetLocation`（[ADR-0210](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0210-dataset-content-and-location-identity.md)）。新上传/ZIP/连接器复制落托管根保留区 `_objects/<upload UUID>/` 并在 `metadata.storage_relative_path` 保存逻辑相对路径。历史 `content_hash` 仅作不可信 hint，旧未读项保持 `unverified`。

定位回填（`dry-run`/`verify` 走数据库 `READ ONLY`；`apply` 每批最多 `500` 条；中断可续跑 `--after <item UUID>`，最终须不带游标全量 `verify`；退出码 `0` 无错 / `1` 不一致或待映射 / `2` 异常）：

```bash
cd apps/api
.venv/bin/python scripts/backfill_dataset_assets.py --dataset-id <UUID> --dry-run
.venv/bin/python scripts/backfill_dataset_assets.py --dataset-id <UUID> --apply --batch-size 100
.venv/bin/python scripts/backfill_dataset_assets.py --dataset-id <UUID> --verify
# 全量改用 --all-datasets
```

### 显式补算旧托管原件

定位回填后用 `verify_legacy_dataset_assets.py` 建立当前原件 SHA-256 基线（不证明与历史标注一致；不搬移/修改原件）：

```bash
cd apps/api
.venv/bin/python scripts/verify_legacy_dataset_assets.py \
  --preview --dataset-id <UUID> --batch-size 100 --output /secure/legacy-plan.jsonl
.venv/bin/python scripts/verify_legacy_dataset_assets.py \
  --apply-plan /secure/legacy-plan.jsonl
```

- 支持 `--item-id <UUID>` / `--all-datasets` / `--after <UUID>`（每批最多 `500` 项）；清单以 `0600` 独占创建，不含物理定位或凭据。
- 单项上限 `5 GiB`、读取预算 `60s`、单次传输等 `15s`，要求 HEAD + 条件 GET + 末次 HEAD 一致。应用仅将原 `unverified` 发布为 `verified`/`present` 并写 `dataset_content.verify`（`legacy_current_baseline`）；退出码 `0` 全部成功 / `1` 存在逐项失败 / `2` 清单或运行异常。

## 受控目录原语、持续扫描与内容快照

- **共享只读原语（`packages/site-storage`）**：中心目录与站点 Agent 共用不可变 `RootSpec` 与跨平台安全根打开（经 `yoao_native` 覆盖 Linux `openat2` / macOS `openat` + `O_NOFOLLOW` / Windows `NtCreateFile`，无普通 `open` fallback）；`dev/inode` + boot identity 前后复核，单目录扫描上限 `5,000` 项 / `2s`，`stage_content` 私有 `0600` unlinked 临时文件按可信文件分类分别施加预算（标定 `4 MiB` / 图像 `64 MiB` / 点云 `512 MiB` / 视频 `5 GiB`，大文件扩展时限最高 `600s`），句柄未决标 `storage_operation_unsettled`。探测/扫描经 Celery `worker_direct` 路由至真实消费来源队列的对应挂载节点（只读 `scan-nodes` 仅发现此类在线 Worker）。
- **持久目录扫描基座（`DatasetSource` / `DatasetScanRun` / `DatasetScanEntry`，迁移 `0196`、`bo0572`，[ADR-0093](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0093-resumable-directory-inventory.md)、[ADR-0220](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0220-multimodal-dataset-source-intake-and-execution-ownership.md)）**：`inventory` 仅观测不自动成样本；`DatasetScanRun` 持代次、`60s` 租约与随机 token，`DatasetScanEntry` 以 `(run_id, path_digest)` 唯一。统一锁序 `Location → Source → Job → Run`（I/O 在事务外），每来源活动运行由部分唯一索引防重。普通 API/worker 经 Assets 原生能力提交检查点，分权角色统一经 `yoao_labeling_v1.task_dataset_item_link_rows` 与授权出箱表协作。
- **全模态内容核验快照（`content_snapshot.py` / `dataset_content.py`，[ADR-0094](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0094-verified-request-content-snapshots.md)）**：目录 `stat` 不证内容一致；首次核验须与扫描 claim 同主机并比对目录/文件 identity，按可信文件分类在物理读取前限制 Gateway/Agent 预算并核验图像、视频（FFprobe）、点云（PCD/PLY/BIN 显式 `bin_layout`/LAS，拒 LAZ）或标定 JSON，回执由数据库触发器禁止改写；非 Agent 图片拒绝 Range，Agent 图片支持单区间 Range，视频走同源短期租约支持 `200`/`206` Range。

## 原地引用、可恢复批量登记与最小授权

- **原地引用（`DatasetReference`，迁移 `0198`、`bo0572`，[ADR-0095](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0095-immutable-directory-reference-tasks.md)、[ADR-0220](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0220-multimodal-dataset-source-intake-and-execution-ownership.md)）**：逐条或批量将观测文件登记为不透明引用（不复制 S3 原件），覆盖图像、视频、3D 点云与多模态目录，与项目关联共用 Dataset 锁（登记用 `NOWAIT`，忙返 `409`）。引用任务写入守卫采用两阶段无锁 I/O 模式：先按已验证原件绑定自带模态与预算在行锁外完成回源和哈希核验，再取短时 `Task` 行锁（锁生命周期端点取 `FOR SHARE`）复核绑定修订未漂移，与 `original-identity`/`original-playback` 的有界 `FOR SHARE` 协同消除并发 `409 content_busy` 竞态。
- **可恢复批量登记、视频出箱与增量 Scene（`DatasetRegistrationRun/Entry`、`dataset_source_media_deliveries`，迁移 `0199`、`bo0572`，[ADR-0096](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0096-durable-directory-registration.md)）**：先全量预检再显式确认登记；单片 `25` 项 / `90s`、`60s` 租约分段续租围栏（任务硬限时适配 600s 大文件双读预算），Beat 每 `30s` 恢复待派发或失租分片。支持 `reference|managed_copy` 与 `none|preview|on_demand` 独立策略（默认 `reference/preview`），仅策略变化也需重扫预检。视频确认登记在提交事务中写入持久化出箱 `dataset_source_media_deliveries`（由 `assets_owner` 授权函数维护），消费端 `dataset_import_delivery` 异步唤醒视频派生管线（schema 2 引用回执）；多模态目录按 `(scene_key, frame_stem)` 分组并接入增量 Scene/Task/相机链接创建。首次人工确认登记支持勾选延迟交接，在登记完成后依据快照根锚点自动开启 24 小时 `pure_additions` 周期同步计划。

### 目录管理的最小授权

`Dataset.created_by` 是目录数据集最小管理边界（[ADR-0097](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0097-directory-ownership-previews-and-lifecycle.md)）：超管管全部，项目管理员仅管自己创建的数据集并叠加位置可见性；由 `dataset_source_access` 统一提供 SQL 范围。耗时 I/O 前后及分块提交前重查当前账号、来源权限与初始 API Key 证明（撤权中断未提交部分，不撤销员工既有任务；停用来源/位置则阻断业务读图）。

## 外部 S3 与 SFTP 持续引用

探测、浏览、扫描与读取由 Assets Source 进程凭短期单次绑定证明在自身进程解封凭据执行（API/worker 不碰密文）：

- **外部 S3（[ADR-0098](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0098-strict-external-s3-references.md)）**：逐页在 `ScanEntry.observed.checkpoint` 保存原始 `ContinuationToken`，LIST/HEAD/GET 严守原始 ETag 与固定 VersionId，`before-send` 锁死配置 endpoint 并禁用代理；读方在 Location 锁内以 MVCC 读 Connection 避免反向死锁。
- **SFTP（[ADR-0099](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0099-qualified-sftp-references.md)）**：`STORAGE_SFTP_ROOTS` 声明已核验只读 jail（绑定 `host/port/username/完整主机公钥`，`base_path` 须为 `/`）；客户端使用独立 `HostKeys` + `RejectPolicy` 且直连白名单解析后的固定 IP（防二次 DNS）；资格摘要构成扫描锚点，变更须先禁用位置再协调全部进程。

## 增量同步、内容修订与选择规则

- **手动增量比较（[ADR-0100](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0100-preflight-owned-source-differences.md)）**：完整预检相对已接纳路径头生成六类差异（中断不推断缺失）；确认仅新增固定选择范围，变化与未见保留历史绑定。
- **周期协调（`DatasetSourceSyncSchedule`，迁移 `0202`）**：Beat 每 `60s` 唤醒最多 `100` 个到期来源（`90s` 数据库令牌路由至固定 worker），锁序 `Location → Source → Schedule`。默认除全相同外停在核对门禁；显式开启 `new_file_policy=pure_additions`（迁移 `0205`，[ADR-0105](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0105-opt-in-pure-addition-sync.md)）时，仅整轮全为新增/相同且无错才自动走 `additions_only` 确认。领域账本持久保留，不随 AsyncJob 清理删除。
- **内容修订与路径头（迁移 `0203`，[ADR-0102](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0102-explicit-directory-content-revisions.md)）**：`DatasetSourceItem` 为路径当前头，`DatasetSourceRevision` 记录不可变接纳历史（`before_revision_id` 防 ABA）。接纳实际内容变化单事务建新样本/空白任务并推进头。
- **选择规则变更（[ADR-0106](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0106-reviewed-source-selection-changes.md)）**：仅限 `recursive/include_globs/exclude_globs`，经 `preview/apply` 绑定排序接纳头指纹后递增来源修订并阻断旧周期计划。

### 同摘要观测重新核验

完整预检 `observation_changed` 可显式接纳为同 `Item/Asset` 新 `DatasetSourceRevision`（继承 `owns_item`，不改业务身份、Reference、标注或 metadata；托管复制不重传原件）。读取按同 `Source/Item/Asset` 选最新接纳观测（[ADR-0103](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0103-explicit-same-content-revalidation.md)）。

### 显式定位迁移

同来源完整预检 `not_seen → added` 同 SHA 配对经人工确认后建立跨路径 `DatasetSourceRevision`，通过数据库序列 `acceptance_order` 追踪最新路径，原 `DatasetReference` 稳定不变（旧预览退出读取待回收，旧路径回归视作新增候选；迁移 `0204`，[ADR-0104](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0104-explicit-source-relocations.md)）。

## 位置来源诊断与已采纳源索引规模

- **只读诊断（`storage_source_summary` / `storage_source_diagnostics`）**：按当前账号裁剪后批量汇总保留业务样本的六态可用性、有效预览与活动/最近完整扫描预检记录，零物理 I/O。
- **去重索引规模（`storage_source_usage`）**：在单条 SQL 快照内按当前 `DatasetSourceItem` 校验头/修订/Item/verified Asset 关系并去重统计（同时覆盖 `reference` 与 `managed_copy`）：
  - `filesystem`：按冻结 `host(boot-id 摘要)/root/base` + 相对路径归组（多不可比主机域则整范围未知）；
  - `S3`：按冻结 `endpoint/bucket` + 完整精确 key + `VersionId`（不同版本分计）；
  - `SFTP`：按冻结 `root_handle/qualification` + 远端路径。
  同址冲突排除整组，已确认小计与未知总量分列，响应不外露内部路径/端点/键。
- **外部原件责任声明（迁移 `0244`）**：`DatasetSource.external_protection` 与独立 `external_protection_revision` 记录责任方与恢复参考号（不改来源配置修订或缓存，审计 `dataset_source.protection_update`，不构成备份或删除许可）。

## 数据集工作台、个人视图与归档治理

- **工作台观测（`services/dataset_workbench.py`）**：`observations()` 单 SQL 联合 Item/Asset/Reference/Source/Location/差异/缓存/副本/Agent 状态派生六态（`verified`/`missing`/`changed`/`preview_only`/`unavailable`/`unverified`）与 `allowed_actions`；`item_query()` 支持多维筛选并以 `MATERIALIZED CTE` 限制当前页水合；`workbench()` 复用 Data Manager 权限单次 `UNION ALL` 聚合各关联项目可见任务计数。
- **个人保存视图（`dataset_saved_views`，迁移 `0206`）**：按 `(dataset_id, owner_id, name)` 唯一，仅存动态查询 JSON（需 `datasets:read`，单用户单数据集最多 `100` 个，Dataset 行锁下校验）。
- **归档与恢复（迁移 `0214` `dataset_lifecycle`）**：新增 `archived_at`/`archived_by`/`lifecycle_revision`，预览签发有序关系指纹，归档仅持 `User → Key → Dataset NO KEY UPDATE NOWAIT`（不反向等 Location/Source/Task）。写入口与扫描/同步/质量/训练新选择捕获 `lifecycle_revision`，归档恢复不复活旧排队任务；已就绪冻结训练版本与已有 Task 读图标注不受阻断。

## 图片质量检测与固定范围批量复核

- **质量运行（`dataset_quality_runs/results`，迁移 `0207`）**：冻结提交时成员与 `Item/Asset/SHA/size`，仅检 `verified` 图片（保留无法解码字节的完整 SHA 证明，精确重复按本轮 `bytes_verified` 的 `SHA+size` 聚合）。Worker 按 `generation + task/job ID + 120s 租约` fencing，每块最多 `25` 项 / `60s` 逐项提交（引用派指定节点 `direct`，托管派 `media`），Beat 每 `30s` 恢复过期租约；取消使 generation 失效，显式恢复仅跑 `pending`。人工决定乐观修订审计，不自动影响训练资格。
- **固定范围批量复核（`dataset_quality_review_batches/members`，迁移 `0208`）**：预览冻结成员规则、内容证据与 `review_revision`，确认不再重查动态范围；Result 行锁带 `populate_existing` 防缓存旧修订；部分完成为合法终态，取消恢复仅遍历 `pending`。
