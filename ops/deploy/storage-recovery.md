---
title: 一致备份与隔离恢复演练
audience: [ops, dev]
type: how-to
status: stable
last_reviewed: 2026-10-26
---

# 一致备份与隔离恢复演练

数据库记录与对象文件属于同一恢复点。本仓库提供离线隔离演练，使用两套全新随机资源（独立库、Redis、九用途桶，复用本机 PG/MinIO，不读真实业务数据，不启 API/Web/Worker/Beat）在**销毁源端后**恢复到空目标并逐项校验完整性。

## 执行演练与故障注入

先完成[独立工作树环境](/dev/how-to/worktree-environments)准备（迁移账号需可创建/删除演练库，已有运行账号保持原权限）：

```sh
apps/api/.venv/bin/python scripts/verify_worktree_recovery.py
# 可选：输出脱敏私有报告（用完删除）
apps/api/.venv/bin/python scripts/verify_worktree_recovery.py --report /tmp/recovery-report.json

# 故障注入（预期退出码 1、清理状态 verified）
apps/api/.venv/bin/python scripts/verify_worktree_recovery.py --fault object
apps/api/.venv/bin/python scripts/verify_worktree_recovery.py --fault dump
apps/api/.venv/bin/python scripts/verify_worktree_recovery.py --fault key
apps/api/.venv/bin/python scripts/verify_worktree_recovery.py --fail-after restore-db
```

退出码 `0` 表示演练与资源清理通过（不代表生产 RPO/RTO 承诺）。脚本拒绝既有资源、非空目标或未知客户端；清理失败返回 `1` 并保留 owner 信息供核对。

## 备份代次与离线快照边界

备份先写私有目录，最后原子发布完成标记（无完成标记不可恢复）。默认预算：≤10,000 对象、≤64 MiB/对象、≤512 MiB 对象总计、≤128 MiB dump。

| 内容 | 校验与边界 |
| --- | --- |
| PostgreSQL custom dump | 完整 schema + 数据 + SHA-256；不恢复源角色所有权 |
| 九用途映射与逐对象清单 | 去重物理桶（含空桶）、完整 SHA-256、字节数与 metadata；格式 schema2 固定观察版本，版本化桶仅接受每 key 恰好 1 个当前版本（有额外历史 / 删除标记 / 未完成分片拒绝发布）；恢复仅接受空未版本化目标 |
| 配置、迁移头与数据库对账证据 | 代码提交、迁移头、表行数与内容指纹；不复制真实 `.env` |
| 外部原件保护声明与独立密钥 | 登记的责任方 / 编号保留不改写，但**九桶备份不含外部原件**；生成演练专用 Fernet key |

- 旧 Redis 队列不恢复，不自动重放未完成作业。生产停写必须覆盖 API、所有 Worker/Beat、清理与外部写入。

## 恢复顺序与物理映射

恢复流程：验证备份与密钥 → 销毁演练源 → 创建空库并 `pg_restore`（核对迁移头后授权运行账号）→ 逐项复制对象到空目标桶并回读 SHA → 在表 owner 权限与 `yoao.restore_training_storage=on` 事务标记下，**仅映射白名单内的 `storage_ref.bucket/storage_identity`** 并记变换账本 → 运行业务校验器。

**绝不映射 / 改写的冻结事实**：原始 dump、业务 ID、内容身份、冻结 snapshot/manifest/ZIP、Run/Preview/Evaluation/AL 规格与回执、模型权重 provenance、原件 Creation 账本、核验历史、声明 Hold 与审计归档历史 OID；未知或 NULL 历史归属不自动接管，pending 不自动发布。

### 增量迁移与降级保护总表（`0215`–`0267`）

| 迁移 | 责任家族 / 表 | 需刷新进程与队列 | 降级与恢复约束 |
| --- | --- | --- | --- |
| `0215` | 位置维护状态与 `storage_operations` | API、全部存储读写 Worker | 存在修订或未收尾操作禁降级 |
| `0216`–`0219` | 托管原件退役断言、保留策略 / Hold、完整核验与创建账本 | API、`default`/`cleanup` Worker、Beat | 非空禁降级；创建账本与核验历史不在物理映射白名单 |
| `0220`–`0222` | 训练版本 / 实验 / 预览 / 评估 / 主动学习 `storage_ref` | API、`export`/`default`/`cleanup` Worker | 有归属或清理意图禁降级；旧 NULL 须显式 `storage-pin` |
| `0223`–`0229` | 头像、导出 ZIP、报告 / 评论 / 指南附件、审计归档、持久 RLE | API、`export`/`cleanup`/`maintenance` Worker、Beat | 有归属 / 保护行禁降级；移除对象存储冲突自动过期规则 |
| `0230`–`0237` | 独立 Task 原件、金字塔、视频派生、导出媒体包、NuScenes 辅助原件 | API、`media`/`export`/`cleanup` Worker、Beat | 仅映射保存 `bucket/storage_identity`；非空禁降级 |
| `0238`–`0241` | 图片 / 多文件 / 整视频预标输入版本化租约 | API、`ml`/`cleanup` Worker、Beat | 须 `import` 桶开启版本控制；有租约 / 墓碑禁降级 |
| `0242`–`0246`, `0249` | 占用分类、外部保护声明、增量账目、去重故障状态 | API、`default`/`maintenance` Worker、Beat | 保留原始观测；非空禁降级 |
| `0243`, `0245`, `0247`–`0254` | 九用途新分配切换与 `schema2` 引用 | API 及对应用途读写 / 清理 Worker | 仅后续新分配用新目标；本地九桶恢复拒绝 `schema2` 或外部目标 |
| `0255`–`0260` | 迁移清单 / 复制 / 增量 / 窗口、任务停滞提示、准确版本回收 | API、`default` Worker、Beat | 独立于 AsyncJob 保留；非空禁降级 |
| `0261` | 每日观测率分母（`storage_observation_buckets`） | API、`default`/`media` Worker | 按原位置与 UTC 日保留；非空禁降级 |
| `0262`–`0264` | 窗口最终封存、托管读取发布、九用途切换 / 回滚 | API、全部存储消费 Worker | 非空禁降级 |
| `0265`–`0267` | 站点与 Agent 身份、命令回执（`site_agent_commands`）、引用备用来源（`dataset_reference_replicas`） | API、`default` Worker | 保留身份修订、未收尾关闭证据与副本授权；非空禁降级 |

## 通用部署与回退不变量

以下各归属升级与九用途切换均遵守同一基线（下文仅列各家族差异）：
1. **升级顺序**：暂停对应写入 / 清理并等待旧请求 / Worker 物理收尾 → 应用增量迁移 → 刷新所属 API、Worker 与 Beat（挂载源码无需重建镜像，烘焙镜像按部署方式更新）→ 核对任务注册后再恢复入口。
2. **禁止静默回填**：历史 NULL 归属不按当前环境变量 / 桶猜读或自动接管，保留原记录与对象；pending 不按年龄自动删除。
3. **回退与降级**：存在新归属、绑定或墓碑时拒绝破坏性降级；应用回退须保留 schema，用途切换通过同一预览确认流程将后续分配切回 A。
4. **九桶恢复工具边界**：本地九桶离线恢复**不覆盖**任一用途的 `schema2`、外部 S3 目标或 provider 准确版本回执，修改首个映射前明确拒绝；数据库含连接密文不代表外部对象已备份，须独立保护外部目标。

## 各对象家族归属与恢复要点

### 训练版本存储归属的部署顺序

- 迁移 `0220`：先取消活跃旧构建并确认 export Worker 物理退出；旧 `ready/failed/cancelled` 版本经 [storage-pin](/api/guides/training-datasets#固定存储归属与历史版本核验) 在 legacy A + training 桶显式核验（预算 ≤100,000 对象 / 64 GiB / 600s，每 API 进程共享 1 个名额）。缺独立输入 SHA 拒绝接管。

### 训练实验产物归属的部署顺序

- 迁移 `0221`：先停实验 / 续训 / 自动策略 / 参数搜索并确认训练进程组退出（`lost` 不代表退出），盘点未过期上传 URL；终态且无租约旧实验经 [Run storage-pin](/api/guides/training-datasets#实验产物归属与历史核验) 核验（≤10,000 次执行 / 100,000 对象 / 64 GiB / 600s，共用每进程 1 名额）。模型权重沿同项目 Run/Attempt 外键解析。
- **预览 / 评估 / 主动选样（`0222`）**：旧记录经[三个辅助 storage-pin](/api/guides/training-datasets#辅助产物归属与历史核验)核验（预览无 CPU 租约且 PUT 窗口到期；历史封存 `lost` 须非当前、claim 空且有 `completed_at`）。

### 头像、导出、附件、指南、RLE 与审计归档归属

- **上传头像（`0223`）与切换（`0243`）**：盘点旧 `users.avatar_ref`，无归属旧 token 返 `404` 须重传或选内置；刷新 cleanup Worker 与 Beat。
- **异步导出（`0224`）与视频独立媒体交付（`0237`）**：历史无输出证明的未完成 Job 须重跑；视频输入限已登记原件，单件 ≤5 GiB、≤1,000 Task、总 ≤20 GiB，核对 Worker 本地 `ffmpeg/ffprobe`（探测预算 300s，共享 transfer 每进程 2 槽、单视频 profile 10 GiB + ZIP 8 GiB 暂存）。恢复失效关联缓存索引，不延长 168h 共同截止。
- **报告附件（`0225` / 切换 `0245`）**：前后端同步升级（旧 `upload-init` 返 `409`）；启动移除 bug 桶应用 180 天整桶 lifecycle 并独立确认已消失。
- **审计归档（`0226`）**：维护账号须具分区 DDL 权限；对象 UUID 条件创建并回读后以 `NOWAIT` 锁升级同事务 DROP 源分区与发布 ready；无自动过期或删除入口。
- **评论附件（`0227`）**：前后端同步改认证 raw 上传 / 下载（≤20 MiB）；移除 annotations 桶应用 `comment-attachments-90d` 规则，固定 90 天与软删 7 天宽限取较早。
- **指南图片（`0228`）**：前后端同步升级，确认 `app.workers.cleanup.purge_guide_assets`（5 分钟调度）已注册；清单 PATCH 须带 `guide_assets_revision`。
- **持久 RLE（`0229`）**：旧 portable 摘要逻辑键改由候选 UUID 物理定位；恢复保留 gzip 原压缩字节与 `raster_mask_publications` 保护记录。
- **独立 Task 原件（`0230`–`0231`）**：新直传经 import 暂存再由服务端条件建最终对象；视频临时播放单 Uvicorn 进程最多 2×5 GiB stage、最多 8 并发响应（当前仅资格化单实例，重启 / 跨实例原租约返 `410`）。
- **NuScenes 辅助原件（`0235`–`0236`）与图片导出**：raw LiDAR / 地图登记独立 `DatasetAuxiliaryOriginal`；历史缺归属须用原始数据重导。

### 托管原件准确版本回收与预标临时输入

- **托管原件准确版本回收**：刷新 API / `default` Worker / Beat；回收前须经位置维护或迁移窗口停止来源并排空访问，执行器须有 `DeleteVersion` 权限且目标桶真正遵守版本语义。恢复若换桶产生新 VersionId，不可复用旧回执。入口见[受控回收准确版本](/user-guide/datasets/storage-connections#受控回收准确版本)。
- **图片预标临时输入（`0239`）**：部署者先对 `import` 桶开启版本控制并核对已移除 `import-artifacts-7d` 规则，确认 `recover_prediction_inputs` 已注册；PUT 返回 `null` 版本拒绝发布。

### 整视频预标输入的部署与恢复

暂停整段预标 / 失败重试 / 预测测试并等待模型、视频读取与 probe 收尾 → 迁移 `0241` → 刷新 API / 预标 / cleanup Worker 与 Beat（无需重建 ML 镜像）。沿用 `import` 桶版本控制，v3 单对象上限 5 GiB，输入 2h / 恢复 7 天首次期限；存在 v3 责任（含 `deleted` 墓碑）拒绝降级。恢复仅映射操作桶与物理身份，不续签也不重放队列。

## 九用途新分配切换的部署顺序

除遵守上述通用不变量外，各用途额外约束如下：

### 审计归档用途切换的部署顺序

完成 `0226` 后停归档调度 → 应用 `0247` → 刷新 API 与 maintenance Worker → 预览确认开放切换。归档永久保留，不设生命周期删除。

### 导出用途切换的部署顺序

1. 停导出写入与清理，应用 `0248` 并刷新 API 与 export / cleanup Worker。
2. 外部前缀命名切换（`_aap_managed/export/` → `_yoao_managed/export/`）须停旧准入与排空 worker / 执行账本，备份后依次应用 `bo0476`、`bo0477` 并刷新进程。外部账号策略参考 `infra/docker/registered-export-policy.example.json`（用 `s3:prefix` 仅限新旧两根，新根开放写删、旧根保留读与必要精确删除，严禁全桶写删）。
3. 恢复后实测下载 1 个旧 ZIP、1 个新 ZIP 及包内媒体链接，核对 `endpoint / bucket / key / VersionId / SHA`。

### 导入暂存、数据集原件与媒体缓存用途切换

- **导入暂存（`0250`）**：刷新 API 与预标 / Mask 导入 / 临时输入清理 Worker；目标外部 S3 须对浏览器与模型均可达且已开版本控制。
- **数据集原件（`0251`）**：刷新 API 与上传 / 复制 / 读取 / 退役核验 Worker；目标须支持空 PUT 与非空条件 MPU。
- **媒体缓存（`0252`）**：刷新原图缓存 / 目录预览 / 缩略图 / 金字塔 / 视频派生 API 与 Worker；新浏览器 URL 走平台同源接口，无需为 B 桶另配 CORS。

### 标注文件用途切换的部署顺序

应用 `0253` 并刷新独立 Task 原件 / RLE / 评论附件 / 指南图片读写与清理的 API / Worker；外部目标须通过条件 PUT、非空条件 MPU、完整读回与准确收尾探针。评论附件 90 天期限与原清理权限不变。

### 训练文件用途切换的部署顺序

应用 `0254` 并刷新训练数据包物化、五类训练 owner I/O 与清理的 API / Worker。带根初始化来源仅派发给声明 `runtime_identity.training_saved_prefix_schema>=2` 的监督器（缺字段按 1 处理，不要求为此自动升级镜像）。旧 NULL `storage-pin` 仍只在 legacy A 核验。
