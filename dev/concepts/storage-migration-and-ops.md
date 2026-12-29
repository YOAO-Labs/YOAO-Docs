---
title: 对象存储迁移、站点 Agent 与容量观测架构
audience: [dev, ops]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 对象存储迁移、站点 Agent 与容量观测架构

本页说明对象存储受控迁移（清单、可恢复复制、维护窗口、源端封闭、读取映射与九用途原子切换/回滚）、只读站点 Agent 与显式引用副本，以及六分类对象占用盘点、增量对账与来源故障/观测率架构。（文中提及的 `0209`–`0267` 等历史迁移编号现已统一归并入 `alembic/versions/0001_baseline.py`，保留编号仅作设计溯源。）

关联文档：[存储位置、连接器与用途绑定](./storage-connections) · [数据集、目录来源与增量同步](./dataset-sources-and-sync) · [原件验证读取、缓存与保留回收](./original-access-and-retention) · [迁移清单与切换运维](/ops/deploy/storage-migration-inventory)。

## 配置源迁移清单与可恢复复制计划

- **配置源迁移清单（迁移 `0255`）**：`storage_migration_inventory` 固定部署端点与九用途桶映射，将 `≤32 MiB` 私密报告 BYTEA 与 SHA 存入 `storage_migration_inventories`（沿终态 Job 30 天级联，公开 DTO 仅返摘要）。Worker 单次 `pending → running` 领取、无锁受控线程读取，真实关闭后才发布终态，`migration_ready` 始终 `false`。
- **初次复制与增量批次（迁移 `0256`/`0257`）**：`StorageMigrationCopy` 独立于短期 AsyncJob，在 `REPEATABLE READ READ ONLY` 事务经 27 家族固定投影生成配对目录与 SQLite 计划，逐对象 delta 独立短事务提交（`writing/nonce` 先于 PUT，ACK 先于完整回读）。目标为已登记全局 S3 独立命名空间；普通 Worker 不碰凭据，由 Assets Source 复核 attempt、双 Permit 与 nonce 并持私有持久 spool 锁防孤儿在途写。后续增量批次绑定唯一父批次与逻辑证据摘要（父批次有后继即只读，复用行须完整读回目标版本才计 `verified`）。

## 维护窗口、源端封闭、读取映射与原子切换

- **迁移窗口专用准入（迁移 `0258`）**：`StorageMigrationWindow` 经窗口修订 CAS 与来源 Gate 串行（`draining → stopped`、`closing → active`）。窗口读取须联查任务/Attempt/修订/固定源与停止 Gate 再登记 `StorageOperation`，外部预签名或未登记调用不受证明（`source_quiescence_proven=false`）。

### 原生源端写入封闭

运维命令 `scripts/storage_source_fence.py` 通过私有 Journal、固定拒写入口与完整源进程退出封闭已签发 URL 与在途写入（限定本机回环 HTTP、单实例固定 MinIO 迁移源与登记 Docker 拓扑；默认新部署已切换为 RustFS 1.1.0；不写应用库、不提供 HTTP 导入证明，见[MinIO 原生源端封闭](/ops/deploy/storage-migration-inventory#minio-原生源端封闭)）。

### 最终清单与复制封存

迁移 `0262` 将本地运维原生 Journal 的耐久应用 claim 与数据库最终核验记录绑定（阻止独立解封）。封存先短事务冻结后继批次，事务外物化 baseline + 全部 delta 核验完整清单与决策，再在 Journal 锁内复核原生状态并 CAS 落库；最后一次任务必须为含复用版本的完整 `verify`。晚到物理 delta 仍持久保存，改变已封存证据则置待解除状态。

### 已封存的原件读取映射

迁移 `0263` `StorageMigrationReadPublication`（沿用 Finalization ID）与不可变 Route 将逻辑源 A 映射至目标 B 的准确版本（`PhysicalReadPlan`），登记 `migration_read_<pub>` 许可：

- Reader 两次 HEAD、条件探测与 GET 固定目标回执 `VersionId`/ETag 并复核完整 SHA/大小，凭据取自当前连接；`storage_migration_artifact_reads` 覆盖原件、训练产物/脱敏日志、导出 ZIP/媒体、媒体缓存 Range、头像/报告附件、审计归档、RLE 与 Mask 暂存只读接缝（写入与删除不经此接缝）。
- 撤回先提交 `withdrawing` 禁新路由 I/O，待所属许可归零后提交 `withdrawn`（不可重新激活）。

- **九用途原子切换与回滚（迁移 `0264`）**：`StorageMigrationCutover` 固定 Publication ID 与前后九用途绑定向量；运维 CLI 凭独立 `ASSETS_SOURCE_SAVED_IO_CUTOVER_TOKEN[_FILE]` 触发 Assets Source 探测后，单事务 `NOWAIT` 原子更新九行（不改历史 `storage_ref`）。回滚状态机 `active → rollback_draining → rollback_bound → rollback_restoring → rolled_back`：先排空 B 并用独立 Journal 封闭 B 原生写入 → fsync B rollback claim → 恢复九项 A 绑定 → 撤回读取发布、解绑 A claim 并恢复 A 入口 → 恢复 B 只读应用准入（B 物理保持只读并留 claim）。

## 只读站点 Agent 与显式引用副本

- **只读站点 Agent（迁移 `0265–0266`）**：`kind=agent` 仅向中心发起出站 HTTPS（`/api/v1/site-agents/pair` 与 `commands/{poll,chunks,result}`），实际绝对根仅留 Agent（`apps/storage-agent` + `yoao_site_storage`）。PostgreSQL `site_agent_commands` 存命令与关闭证据，Redis 中继分块（单块 `≤256 KiB`、单文件 `≤64 MiB`）；传输 `received` 与业务 `applied` 分离，撤销/过期凭据仅允许回报已有命令关闭证据（`retired=True`）。详见[站点 Agent](/ops/deploy/site-agents)与[站点 Agent API](/api/guides/site-agents)。
- **显式引用副本（迁移 `0267`）**：`DatasetReferenceReplica` 保存同数据集、同 SHA-256 与大小的定向 `A → B` 关联与优先级（已撤销不可重启用）。`reference_snapshot` 先核 A 业务权限与缓存，再按显式关联从 B 读取（实际 I/O 与维护/故障观测归 B，业务身份与冻结血缘归 A）。

## 容量观测、增量账目与健康诊断

### 平台对象占用快照与六分类归属（迁移 0209、0242）

`GET /api/v1/storage/buckets` 读取 PostgreSQL `storage_usage_snapshots`（零 S3 I/O）；仅超管显式 `POST /api/v1/storage/usage-inventory` 启动盘点（`default` worker，每页 `1,000` 对象、每段 `10` 页/`30s`、段间 `1s`、每桶 `10,000` 页、整轮 `24h`，Beat 每 `30s` 回收超 `120s` 租约）。单条 SQL union 按各 owner 保存地址归入六类（跨类冲突入未归类，字节数仅取 LIST）：

| 分类 | 归属依据 |
| :--- | :--- |
| **托管原件** | 原件创建责任、Dataset 原件定位/保留、`TaskOriginal`、辅助原件 |
| **预览与缓存** | 来源预览、完整原图缓存、图片金字塔、视频派生、训练预览 |
| **训练版本文件** | `TrainingDatasetVersion` 已登记前缀及删除意图 |
| **临时产物** | 创建暂存、预测输入、导出 ZIP 及独立导出媒体 |
| **其他平台对象** | 训练实验/评估/选样、头像、报告/评论附件、指南图片、原生 Mask、审计归档 |
| **未归类** | 无一致归属或跨分类冲突对象 |

### 当前对象增量与周期核对（迁移 0246）

`storage_usage_mutations` 在物理 I/O 前记录受控写入与删除生产者的幂等意图（单次确认成功、非 `null` 版本、完整 SHA/大小回读且 permit 收尾后才确认净变化）。整桶盘点保留两个成功代次以对比区间增量（未接入方单列未解释变化）；`storage_usage_schedules` 支持 `1–168h` 周期盘点（默认关闭）。

### 任务推进观测（迁移 0259）

`AsyncJob.last_progress_at` 与 `progress_observation` 记录扫描、登记、容量盘点、迁移清单与迁移复制五类任务的真实工作推进（心跳/lease 不刷新）；运行中有效观测超 `900s`（15 分钟）前端提示核实（处置见[Celery Worker 卡死](/ops/runbooks/celery-worker-stuck#存储任务的无进展提示)）。

### 来源故障状态（迁移 0249）

稀疏表 `storage_fault_states` 经 `bo0486` 收口至 `yoao_assets_v1` 固定函数：I/O 前保留数据库序号并由私有密钥封存范围，完成后凭同一证明更新水位并与审计同事务（独立连接，锁等待 `250ms`、语句 `1s`、预算 `2s`，失败不污染业务事务）。`faults` 查询按当前管理员来源 ACL 隔离，不外露内部摘要或凭据。

### 原图与预览的窗口观测率

迁移 `0261` `StorageObservationBucket`（`bo0486` 收口至 Assets 固定函数，普通账号无表/列读写权）按 UTC 日期/位置/来源/指标原子 UPSERT 实际严格回源与新建预览的成功/失败数（缓存命中不计），供故障面板只读汇总当日观测率（零分母为 `null`）。
