---
title: 对象存储迁移：清单、复制、封存、切换与退役
audience: [ops, dev]
type: how-to
status: stable
last_reviewed: 2026-10-26
---

# 对象存储迁移：清单、复制、封存、切换与退役

平台九用途对象存储从默认源端 A 迁移到已登记全局 S3 目标端 B，采用九阶段不可变证据链。清单、初次复制与增量复制均不修改绑定或停止旧写入口（`migration_ready` 固定 `false`）。

## 迁移阶段总览

| 阶段 | 迁移 / 脚本与入口 | 核心职责与边界 |
| --- | --- | --- |
| 1. 源端清单盘点 | `0255` · 控制台 / `scripts/inventory_storage_migration.py` | 只读扫描九用途桶、版本、删除标记与 multipart，完整算 SHA-256 输出封存 JSONL |
| 2. 业务定位目录与初次复制 | `0256` · 控制台 / `scripts/inventory_storage_references.py` + `scripts/copy_storage_migration.py` | 关联 27 类 DB 保存记录，目标端条件创建、完整读回核验并记源→目标 `VersionId` 回执 |
| 3. 准备后续增量批次 | `0257` · `POST /api/v1/storage/migration-copies/{parent_id}/generations` | 继承冻结目标与声明，复用未变版本回执、仅复制增量，父批次转只读 |
| 4. 迁移维护窗口 | `0258` · `POST /api/v1/storage/migration-windows` | 排空并阻断默认来源普通登记访问，仅允许本窗口清单与后继复制只读访问 |
| 5. MinIO 原生源端封闭 | `scripts/storage_source_fence.py` | 在受控网关与容器拓扑将源入口切只读 GET/HEAD、禁生命周期、清未完成 multipart 并重启源 |
| 6. 绑定窗口并封存最终增量 | `0262` · `scripts/finalize_storage_migration.py bind / seal` | 绑定原生 `held=true` 证据、窗口、最终完整清单与完整 `verify` 的后继复制批次 |
| 7. 发布托管原件读取映射 | `0263` · `scripts/finalize_storage_migration.py publish-reads / withdraw-reads` | 发布已封存对象准确目标 `VersionId` 只读路由（原件 / 训练 / 导出 / 附件 / 媒体缓存） |
| 8. 九用途原子切换与回滚 | `0264` · `scripts/cutover_storage_migration.py preview / activate / begin-rollback / bind-rollback / restore-source` | 原子切换九用途新分配至 B；故障时封闭 B 新写并将未来分配切回 A |
| 9. 正向观察与旧实例退役 | `scripts/verify_storage_migration_observation.py` | 记录观察期、旧签名截止与保留清单，按现场网络移除旧端流量并停机 |

## 阶段 1–4：控制台清单、初次复制、增量批次与维护窗口

- **清单（`0255`）**：在「存储管理 → 迁移准备」提交任务（报告上限 32 MiB，保留 30 天；下载至本地须移入 `0700` 目录并设 `0600`）。接口见[配置源迁移清单任务](/api/guides/storage-locations#配置源迁移清单任务)。
- **初次复制（`0256`）**：对封存清单点「准备初次复制」，选已登记全局 S3 并明确九用途 `migrate/rebuild/retain`（准备不写目标）。执行时 `writing/nonce` 先于 `IfNoneMatch="*"` PUT，`VersionId` 先于完整读回保存；失败对象支持按 64 位摘要分页选择重试，SQLite 检查点认证下载（`0600`）。硬中断仅凭准确 host / boot / PID 退出证据解除 permit，绝不按 TTL 清零。接口见[初次复制计划与续跑](/api/guides/storage-locations#初次复制计划与续跑)。

### 后续清单与增量批次

对已收尾的父批次点「准备后续批次」（`0257`）提交同一来源的新封存清单，父批次转为只读。同端点 / 桶 / 键 / 非 `null` 版本的 SHA / 大小 / ETag 匹配且已有物理创建证据时，继承目标键、nonce 与精确版本回执（执行时先完整读回验证，不重传）；可变或新增版本重新复制。自包含 SQLite 检查点兼容 CLI `status / run / verify`。

### 迁移维护窗口与受控来源只读

在已收尾父批次开启迁移窗口（`0258`，须启用维护协议）：默认来源 Gate 转 `draining` → 登记操作归零后 `stop` → 仅本窗口的清单与后继复制获得只读来源准入。`source_quiescence_proven` 与 `migration_ready` 始终为 `false`（外部预签名与未登记写入仍须原生栅栏封闭）。关闭前先停新专用准入，待操作归零后二次关闭恢复普通准入。

## MinIO 原生源端封闭

`scripts/storage_source_fence.py` 控制本机回环 HTTP 受控 Docker 拓扑（不适用于 HTTPS / 外部反代 / 多节点 MinIO）。

### 受控拓扑与私有配置

- 源容器（`minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e`，具名卷挂 `/data`）仅连 `Internal=true` 私有网（仅含源与入口两容器）；入口（`nginx@sha256:dc5069ad14f19660b141b21236140b91656bf89bbc3e2417c70ae650cd66104c`，`nginx -g 'daemon off;'`，`0700` 配置目录内 `0644` `nginx.conf` 由 `storage_source_fence_docker.gateway_config` 生成）另连仅含自身的非内部 bridge 网（`net.ipv4.ip_forward=0`）并发布 `127.0.0.1:<原端口>:80`。
- 五项资源统一打标 `aap.source-fence.owner`（32 位小写 hex）、`aap.source-fence.checkout`（仓库绝对路径）与 `aap.source-fence.role`（`source / gateway / network / frontend / data`）。
- 在 `0700` 目录保存 `0600` 配置 JSON（`schema: aap.storage-source-fence-config/v1`，含 `owner / checkout / source_container / gateway_container / network_id / gateway_frontend_network_id / source_volume_name / gateway_config_directory / public_endpoint / purpose_buckets`）；状态文件固定同父级 `fence-state.json`。根凭据仅经当前进程 `AAP_SOURCE_FENCE_ACCESS_KEY` / `AAP_SOURCE_FENCE_SECRET_KEY` 传入。

```sh
apps/api/.venv/bin/python scripts/storage_source_fence.py init \
  --config /private/source.json --state /private/fence-state.json
apps/api/.venv/bin/python scripts/storage_source_fence.py preview \
  --config /private/source.json --state /private/fence-state.json
apps/api/.venv/bin/python scripts/storage_source_fence.py seal \
  --config /private/source.json --state /private/fence-state.json \
  --expected-revision 1 --operation-id 540546ac-c81b-4f9d-81a2-8a8a4cc9c434
apps/api/.venv/bin/python scripts/storage_source_fence.py status \
  --config /private/source.json --state /private/fence-state.json
```

`seal` 依次：记录意图 → 入口切只读 GET/HEAD 并重启 → 保存并禁用全部生命周期规则 → 重启源容器 → 逐个终止 multipart 并经 `ListParts=NoSuchUpload` 核验 → 二次重启源并有界扫描 `/data/.minio.sys/multipart` 确认零残留及 tier / 复制 / Restore / batch job 均为空，输出带观测时刻的 `held=true`。恢复写入显式运行 `release`（传最新 `--expected-revision` 与新 `--operation-id`，先失效证明、恢复原规则再开入口写入）。

本地原生验收：
```sh
PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python -m unittest discover -s scripts -p 'test_storage_source_fence_*.py'
apps/api/.venv/bin/python scripts/verify_storage_source_fence.py --manifest /private/owner.json --summary /private/result.json
# 硬杀后清理：--cleanup --manifest <原清单> --summary <新汇总>
```

## 绑定窗口并封存最终增量

需先创建无成员 `NOINHERIT` 控制 LOGIN 并以迁移 owner 授权 `infra/docker/platform-grants.sql -v grant_storage_migration_control=1`，在本地命令进程提供 `STORAGE_MIGRATION_CONTROL_DATABASE_URL`（普通 API/Worker 不持此凭据，亦供 `cutover_storage_migration.py` 共用）。

1. 开启并 `stop` 迁移窗口，完成原生 `seal`。
2. 选新 `--finalization-id` UUID 执行 `bind`（递增窗口修订）。
3. 在窗口内跑最终完整源清单 → 建 B5 后继 → 跑增量复制并执行**完整 `verify`**。
4. 对后继批次执行 `seal` 封存（最终清单须完整覆盖全部源桶、当前对象 SHA 全核验、零未完成上传与冲突）：

```sh
apps/api/.venv/bin/python scripts/finalize_storage_migration.py bind \
  --config /private/source.json --state /private/fence-state.json \
  --actor-id <super-admin-uuid> --finalization-id <new-uuid> \
  --window-id <window-uuid> --expected-window-revision <revision> \
  --expected-native-revision <native-revision>

apps/api/.venv/bin/python scripts/finalize_storage_migration.py seal \
  --config /private/source.json --state /private/fence-state.json \
  --actor-id <super-admin-uuid> --finalization-id <same-uuid> \
  --copy-id <successor-uuid> --expected-revision <finalization-revision>

# 解除绑定（先 invalidating 待旧操作归零后再成 invalidated；不恢复写入）
apps/api/.venv/bin/python scripts/finalize_storage_migration.py invalidate \
  --config /private/source.json --state /private/fence-state.json \
  --actor-id <super-admin-uuid> --finalization-id <same-uuid> \
  --expected-revision <finalization-revision>
```

查询用 `status`；若初次 `bind` 提交应答未知且库内确无记录、窗口无活动任务时可用 `--expected-revision 0` 显式废弃登记意图。

## 发布托管原件读取映射

应用 `0263` 并刷新 Worker 后，对同一个 `sealed` 最终核验发布准确目标 `VersionId` 只读路由（不改写原定位，覆盖托管原件、训练产物、导出 ZIP/媒体、头像、报告/评论/指南附件、RLE、审计归档、带 SHA 的 Mask 导入暂存、终态脱敏日志与媒体缓存同源 Range 读取；旧 A 签名与冻结 ZIP 嵌入链接沿原有效期自然失效）：

```sh
apps/api/.venv/bin/python scripts/finalize_storage_migration.py publish-reads \
  --config /private/source.json --state /private/fence-state.json \
  --actor-id <super-admin-uuid> --finalization-id <same-uuid> \
  --expected-revision <sealed-finalization-revision>

apps/api/.venv/bin/python scripts/finalize_storage_migration.py status-reads \
  --config /private/source.json --state /private/fence-state.json \
  --actor-id <super-admin-uuid> --finalization-id <same-uuid>

# 撤回读取映射（withdrawing 等活动句柄收尾 → withdrawn，随后才可 invalidate + release）
apps/api/.venv/bin/python scripts/finalize_storage_migration.py withdraw-reads \
  --config /private/source.json --state /private/fence-state.json \
  --actor-id <super-admin-uuid> --finalization-id <same-uuid> \
  --expected-revision <publication-revision>
```

## 九用途原子切换与新写入回滚

应用 `0264` 并刷新 API/Worker 后，对已封存 A + `active` 读取发布的完整九用途执行原子切换（任意单用途提前漂移整组拒绝）：

```sh
# 1. 预览九用途真实探针，生成 0600 私有 review 文件（5 分钟有效）并激活
apps/api/.venv/bin/python scripts/cutover_storage_migration.py preview \
  --config /private/a/source.json --state /private/a/fence-state.json \
  --actor-id <super-admin-uuid> --cutover-id <publication-uuid> \
  --expected-finalization-revision <sealed-revision> \
  --expected-publication-revision <active-publication-revision> \
  --review-file /private/review.json

apps/api/.venv/bin/python scripts/cutover_storage_migration.py activate \
  --config /private/a/source.json --state /private/a/fence-state.json \
  --actor-id <super-admin-uuid> --cutover-id <same-publication-uuid> \
  --review-file /private/review.json
```

**仅当切换后 B 出现无法及时修复的严重故障时执行回滚**（保留 A 旧对象与 B 已生成新对象，未来新分配回 A，绝不恢复旧 DB 快照或删除 B 对象）：
1. 查询组状态并 `begin-rollback`（B 进 `rollback_draining`）。
2. 用 B 独立私有目录及 B 凭据执行 `storage_source_fence.py seal` 封闭 B 写入。
3. 组合命令传 A 凭据（`AAP_SOURCE_FENCE_*`）与 B 凭据（`AAP_TARGET_FENCE_*`），执行 `bind-rollback`（停 B Gate + 切回九项 A 地址）与 `restore-source`（撤回 A 读取发布 → 解除封存 → 恢复 A 写入 → 关窗口 → 仅恢复 B 只读 Gate）：

```sh
apps/api/.venv/bin/python scripts/cutover_storage_migration.py status \
  --actor-id <super-admin-uuid> --cutover-id <same-publication-uuid>
apps/api/.venv/bin/python scripts/cutover_storage_migration.py begin-rollback \
  --actor-id <super-admin-uuid> --cutover-id <same-publication-uuid> \
  --expected-revision <active-cutover-revision>
# 在 B 独立配置上执行 storage_source_fence.py seal 后：
apps/api/.venv/bin/python scripts/cutover_storage_migration.py bind-rollback \
  --target-config /private/b/source.json --target-state /private/b/fence-state.json \
  --actor-id <super-admin-uuid> --cutover-id <same-publication-uuid> \
  --expected-revision <rollback-draining-revision>
apps/api/.venv/bin/python scripts/cutover_storage_migration.py restore-source \
  --config /private/a/source.json --state /private/a/fence-state.json \
  --target-config /private/b/source.json --target-state /private/b/fence-state.json \
  --actor-id <super-admin-uuid> --cutover-id <same-publication-uuid> \
  --expected-revision <rollback-bound-or-current-restoring-revision>
```

## 正常切换后的观察与旧实例退役

1. 留存迁移记录（关联 `Cutover / Publication / Finalization / Copy / Window`、九用途切换前后绑定与保留清单、已有恢复记录[一致备份演练](./storage-recovery)及旧 A 最晚签名截止——含最长 7 天冻结 ZIP 链接）。
2. 按现场 DNS / 反代移除旧 A 流量与写入权限并停机；**切勿**为停旧进程调用 `withdraw-reads`、`invalidate`、`release` 或窗口 `close`（否则破坏已迁移历史对象读取路由）。
3. 停机后抽查新写入落 B、旧/新文件均可准确读取；旧源物理删除须另行审批。

## 独立 CLI 工具参考（清单 / 定位目录 / 初次复制）

所有独立脚本从仓库根用 `apps/api/.venv/bin/python` 运行，输出文件在私有目录以 `0600` 独占创建；统一退出码：`0`=完整通过，`1`=封闭但含不完整 / 待续项，`2`=致命错误。

```sh
# 1. 源端对象清单（默认上限：100k 页 / 1M 条目 / 单对象 1GiB / 总 1TiB / 300s，支持 --handling JSON）
apps/api/.venv/bin/python scripts/inventory_storage_migration.py \
  --output /secure/inventory/source.jsonl --label '当前平台存储'
apps/api/.venv/bin/python scripts/inventory_storage_migration.py --verify /secure/inventory/source.jsonl

# 2. 业务定位目录（覆盖 27 类保存记录，REPEATABLE READ READ ONLY；默认 500/页 / 1M 行 / 256MiB / 300s）
apps/api/.venv/bin/python scripts/inventory_storage_references.py \
  --source-inventory /secure/inventory/source.jsonl \
  --output /secure/inventory/references.jsonl --temp-dir /secure/inventory/tmp
apps/api/.venv/bin/python scripts/inventory_storage_references.py --verify /secure/inventory/references.jsonl

# 3. 本地初次复制与核验（目标配置 0600 JSON 含 endpoint_url/bucket/key_prefix/access_key_id/secret_access_key）
apps/api/.venv/bin/python scripts/copy_storage_migration.py plan \
  --source-inventory /secure/inventory/source.jsonl --references /secure/inventory/references.jsonl \
  --checkpoint /secure/inventory/copy.sqlite --target-config /secure/inventory/target.json
apps/api/.venv/bin/python scripts/copy_storage_migration.py run \
  --checkpoint /secure/inventory/copy.sqlite --target-config /secure/inventory/target.json
apps/api/.venv/bin/python scripts/copy_storage_migration.py verify \
  --checkpoint /secure/inventory/copy.sqlite --target-config /secure/inventory/target.json
apps/api/.venv/bin/python scripts/copy_storage_migration.py status --checkpoint /secure/inventory/copy.sqlite
```

- `copy` 目标键格式：`<key_prefix><plan_uuid>/<源定位SHA>/<源内容SHA>`；默认预算 256 MiB/对象、2 GiB 读/传/验、10,000 对象、30 分钟、10s/60s 超时。重跑失败加 `--retry-failed`（可附重复 `--retry-object-id <SHA>` 精确重试）。
- 目录关联结果：`exact_version` / `mutable_null` / `unpinned_key` / `prefix_scope` / `outside_selected_source` / `not_observed` / `conflict` / `unlocated`。

## 空 Test 环境端到端演练脚本

以下演练仅在已初始化且业务为空的工作树 `test` 模式运行，私有 `0700` 目录传全新 `--manifest` / `--summary`（或 `--report`），异常退出用 `--cleanup --manifest <原清单> --summary <新汇总>` 清理，完成后销毁 `test` 模式：

```sh
pnpm dev:worktree -- exec --mode test -- env PYTHONDONTWRITEBYTECODE=1 \
  apps/api/.venv/bin/python scripts/<script>.py \
  --manifest /private/owner.json --summary /private/result.json
```

| 脚本 | 覆盖范围 |
| --- | --- |
| `verify_storage_migration_inventory.py` / `verify_storage_references_current.py` / `verify_storage_migration_copy.py` | 源清单 / 27 家族定位目录 / 复制与硬杀续跑（用 `--report`） |
| `verify_storage_migration_finalization.py` | 窗口绑定、增量封存与解除（支持 `--pause-for-browser`） |
| `verify_storage_migration_{original,artifact,retained,cache}_reads.py` | 源离线 + 目标同键新版本 / marker 下的原件 / 训练与 ZIP / 保留文件 / 媒体缓存 Range 读取与撤回排空 |
| `verify_storage_migration_cutover.py` / `verify_storage_migration_observation.py` | 九用途切换+回滚 / 正向观察+停旧源（`production_retirement_ready=false`） |

恢复演练见[一致备份与隔离恢复演练](/ops/deploy/storage-recovery)；受控只读回退见[升级指南](/ops/upgrade-guide#数据集存储的受控只读应用回退)。
