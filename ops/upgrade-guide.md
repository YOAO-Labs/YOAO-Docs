---
title: 版本升级指南
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 版本升级指南

## 升级前准备与标准步骤

1. **读 CHANGELOG 并备份**：
   ```bash
   docker exec ai-annotation-platform-postgres-1 pg_dump -U user annotation > backup-$(date +%Y%m%d).sql
   ```
   同步备份 S3 对象存储（默认 RustFS，或既有的 MinIO / SeaweedFS）九用途桶（版本化输入桶须保留 `VersionId`）、加密密钥与私有环境文件；通知用户进入维护窗口（当前不支持两版 API 并行滚动升级）。
2. **确认部署归属并停旧写入**：核对 checkout、Compose 项目（如默认开发项目、`yoao-development` 或 LAN 生产 `yoao-production`）、挂载与队列消费者，停止写入口并排空 API / Worker / Beat 在途任务。
3. **检查构建输入变化并更新代码**：
   ```bash
   git fetch --tags origin
   git diff <deployed-commit>..<target-tag> -- apps/api/pyproject.toml apps/api/uv.lock \
     apps/web/package.json pnpm-lock.yaml packages infra/docker infra/compose \
     docker-compose*.yml
   ```
   共享包、依赖或 Dockerfile 变化时必须重建消费镜像（仅改挂载源码无需重建，但 Celery 不会热重载，环境变量变化须重建容器而非 `restart`）。官方推理与训练插件镜像由 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins) 与插件部署器独立维护，不再随主仓构建。
4. **先显式执行迁移**：使用迁移账号，按[当前库版本](#baseline)选择命令，确认数据库已到唯一的 head。
   - 从 Redis 导出锁升级至 PostgreSQL advisory lock 前，须先排空停止旧导出 worker（两类锁不互斥）。
5. **同步启动匹配版本并验证**：启动 API / 全部 Worker / Beat / Web 后验证健康（开发默认地址）：
   ```bash
   curl -f http://localhost:8000/health
   curl -f http://localhost:3000/
   # 查询版本与迁移头
   curl -s http://localhost:8000/health | jq .version
   docker exec ai-annotation-platform-api-1 alembic current
   ```

## 选择数据库迁移入口 {#baseline}

在 `apps/api` 使用迁移账号连接目标库。已有库先停写、排空任务并备份，包括[部署器与 SSH 目标机上的文件](./deploy/ml-backend-maintenance#artifact-paths)。

- **空库**：运行 `alembic upgrade head`，安装 `0001` 基线及后续迁移。
- **当前链上的库**：用 `alembic current` 核对版本，按[迁移门禁](#关键迁移门禁)完成准备后运行 `alembic upgrade head`。已安装的基线不会重复执行。
- **合并前的开发库**：不支持原地升级。旧链也使用过 `0001`，仅看版本号不能判断是否兼容。保留原库和备份，改用独立空库安装。新库不会自动导入旧数据。
- **非空库缺版本、版本未知、多头或迁移来源不明**：停止升级，核查原部署和备份。不要 `stamp`、改版本表或执行基线 SQL 覆盖现有库。

升级后用 `alembic current` 和 `alembic heads` 核对版本，再按部署重放受限角色授权并验证。当前所有迁移均为线性前向迁移（由 `scripts/alembic_migration_policy.py` 校验，无分支合并、不支持向下迁移）。回退时须恢复同一停写点的数据库、对象和密钥，再启动配套的旧程序。

### 当前迁移链（`0001`–`0004`）

| 迁移 | 文件 | 变更内容与升级要求 |
| --- | --- | --- |
| `0001` | `0001_baseline.py` | 完整基线 schema 与库级初始状态（整合历史开发迁移；拒绝在非空无版本库执行，不支持降级） |
| `0002` | `0002_plugin_w1_w5_blockers.py` | 新增 `yoao_inference_routing_v1.scopes.personal_default`、按项目模态过滤个人版默认推理路由并修复 `needs_reauth` 安装投影；升级后刷新 API 与 Worker |
| `0003` | `0003_plugin_icons.py` | 新增内容寻址插件图标表 `yoao_settings_v1.plugin_icons` 与制品绑定 `icon_url` 列，自动迁移库内历史 `icon_data_url` |
| `0004` | `0004_plugin_icon_owner_boundaries.py` | 将插件图标跨模块引用检查隔离至各拥有模块的 `SECURITY DEFINER` 谓词（`yoao_{inference_topology,labeling,learning,identity}_v1.plugin_icon_referenced`）；升级后须重放授权脚本 |

PostgreSQL 授权脚本已统一命名为 `infra/docker/pg-*-{grants,revoke,verify}.sql`（替代旧 `m2b-runtime-grants.sql`、`module-data-grants.sql` 等）。应用 `0003`/`0004` 后按部署类型重放授权并验证：
- **模块 owner 库**：先跑 `infra/docker/pg-module-owners-grants.sql`，再跑 `infra/docker/pg-ordinary-runtime-grants.sql` 与 `infra/docker/pg-ordinary-runtime-verify.sql`。
- **LAN 生产库**：为普通应用账号重新执行 `infra/docker/pg-lan-production-grants.sql`，确认普通应用账号不能直接读取或删除 `public.project_task_views` 中的记录（用户仍可通过平台管理有权访问的任务视图，删除项目时一并清理），且已获得 `yoao_settings_v1.*plugin_icon*` 执行授权。

### 运行时与基础设施升级要点（2026-12）

- **S3 环境变量统一重命名与默认切换 RustFS 1.1.0**：原 `MINIO_*` 环境变量与配置键已统一重命名为 `S3_*`（`S3_ENDPOINT`、`S3_ENDPOINT_DOCKER`、`S3_ACCESS_KEY`、`S3_SECRET_KEY`、`S3_PUBLIC_URL`、`S3_USE_SSL`、`S3_DATA_DIR` 及各桶变量）。开发与生产基础 Compose 默认服务已切换为 `rustfs`（数据卷 `rustfsdata`；`infra/compose/docker-compose.hostvols.yml` 对应 `${DATA_ROOT}/infra/rustfs`）。保留既有 MinIO 实例时显式配置 `S3_ENDPOINT`，**切勿将旧 `miniodata` 卷直接挂载给 RustFS**。
- **团队版与个人版统一通过插件接入推理服务（ADR-0221）**：API 启动不再按环境变量自动同步推理地址，已移除 `ML_BACKEND_DEFAULT_URL`、`ML_BACKEND_OBSERVE_URLS` 以及独立推理服务的 `registry_ingress` 能力与全部 `INFERENCE_REGISTRY_INGRESS_*` / `INFERENCE_RUNTIME_REGISTRY_INGRESS_*` 凭据（`INFERENCE_REQUIRED_CAPABILITIES` 缩减为 7 项，`pg-module-owners-grants.sql` 角色数由 18 减为 17）。旧式仅靠环境变量同步的推理服务须核对项目依赖、清理旧记录后，在插件市场重新安装或通过「连接已有服务」校验 `manifest.json` 接入。
- **官方格式适配器沙箱卷（`format_adapter_artifacts`）**：生产与 LAN Compose 新增 `format_adapter_artifacts` 命名卷与 `FORMAT_ADAPTER_ARTIFACTS_DIR=/var/lib/yoao/format-adapter-artifacts`（`api` 读写，`celery-worker` 与 `celery-worker-export` 只读，且三者启用 `seccomp:unconfined` 与 `apparmor:unconfined` 以支持容器内 `bwrap` 沙箱）。官方格式适配器改为按需从官方插件仓库拉取，不再打入主仓镜像。
- **历史 `uv` 推理插件实例离线升级与迁移**：将既有 Runner 托管的 `uv` 实例迁至统一的 `uv` 源码安装与离线 wheelhouse 契约时，在同时挂载平台队列目录与全部部署器状态根（含 SSH 控制端）的主机使用 `apps/api/.venv/bin/python scripts/ops/migrate_uv_plugin_instances.py` 依次执行 `inventory` → `migrate`（异常回退用 `restore --backup-manifest`；`--backup-root` 须为独立 `0700` 私有目录且位于状态根与队列目录之外）。
- **systemd 单元与 Compose 项目名收敛为 `yoao-*`**：LAN 生产默认项目名已由 `aap-production` 更名为 `yoao-production`；`infra/systemd/` 下模板已统一命名为 `yoao-development-*`、`yoao-production-health.{service,timer}`、`yoao-host*`、`yoao-plugin-deployer.service.in` 与 `yoao-training-executor@.service.in`。升级宿主机守护定时器时按新单元名重装并停用旧 `aap-*` 单元。

## 关键迁移门禁

以下带旧迁移编号的步骤仅供维护合并前的开发环境时查阅。旧编号不对应当前迁移链，不要在新库上执行历史迁移命令。

<span id="native-owner-namespace-cutover" aria-hidden="true"></span>

### Native 数据库协调切换

1. 对照[合并前的命名空间清单](https://github.com/YOAO-Labs/YOAO/blob/17fa628c905e0564d022b446f20c2bfb623f45a6/apps/api/alembic/sql/0474_owner_namespaces.json)核对目标库 schema、专用账号与事务设置并备份。
2. 停所有新准入、结清在途写入与租约；独立事务设库 `CONNECTION LIMIT 0`、旧专用账号 `NOLOGIN`，确认零活跃客户端与预备事务（维护窗口内另闭超级用户入口）。
3. 迁移账号在 PostgreSQL 16 执行 `alembic upgrade head`（冲突或目录摘要不符立即停止，不绕过）。
4. 围栏内更新 DSN / 授权 / 工件，为改名角色重设密码（改名清旧 MD5 密码，不轮换用户签名密钥），核对受限读取与回执重放后再恢复登录与连接上限。

### 媒体输入升级 {#media-input-cutover}

- `bo0222`/`bo0227` 前排空无清单的旧图片批量预标；`bo0228` 前排空旧跟踪 / 修正作业并处置待审候选。升级后按[媒体执行角色](./deploy/docker-compose#media-executor-provisioning)装配授权并刷新消费者。
- `bo0233` 前停旧预测重试并确认排空；若残留历史标记，确认排空后显式传 `alembic -x prediction_retry_legacy_drained=true upgrade head`。

### 回填历史任务数据集关联

迁移并刷新 API / 学习 worker 后运行 `apps/api/scripts/backfill_task_datasets.py`（先 `--dry-run` → 再 `--apply` → 最后 `--verify`；独立工作树停同模式进程后执行）：

```bash
pnpm dev:worktree -- exec --mode dev -- sh -c \
  'cd apps/api && .venv/bin/python scripts/backfill_task_datasets.py --all-projects --dry-run'
```

### Workspace 旧拆分安装 {#workspace-split-upgrade}

当前默认 API 直接在进程内处理 Workspace 业务，不再支持按操作拆分 Workspace URL 或专用 DSN。仍有旧拆分服务的安装**严禁带旧选择器与 Compose 文件链滚动升级**，须在维护窗口备份、隔离验证并排空旧消费者后切回默认装配；切勿把专用、owner 或迁移 DSN 抄入 `DATABASE_URL`。

### 旧模块拓扑升级门禁 {#split-topology-upgrade}

完整源码默认档与退役清单见[进程清单](../dev/concepts/module-deployment#deployment-convergence)。备份数据库、角色、准确对象版本与私有环境文件，先在隔离副本验证，切换时停入口、定时器并排空旧消费者与物理 I/O：

| 旧绑定 | 切换目标与核验 |
| --- | --- |
| Workspace、Labeling Class Query / Video Writer | 停旧进程，删 `LABELING_CLASS_QUERY_*` / `LABELING_VIDEO_WRITER_*` 及旧 Workspace 绑定；复核普通角色三项类目函数，保留 `WORKSPACE_MEMBERSHIP_TIMEOUT_SECONDS` |
| Jobs Queue / Dispatch Relay | 退役旧 HTTP 队列 / relay 与 `JOBS_QUEUE_*` / `JOBS_DISPATCH_RELAY_*`；先装[受限 Jobs 绑定](./deploy/docker-compose#jobs-recovery-provisioning)再启恢复 worker 与 Beat |
| Identity Admission / Mail / 通知 publisher | API 默认内嵌签发。已有外部签发器的部署保留其地址和控制凭据。停用旧邮件进程与 kick 任务，启用 `identity-mail-v2` 后移除旧 Mail DSN、`mail-v2` profile 和 API/worker 的 `SMTP_PASSWORD(_FILE)` |
| 独立 Notifications socket / publisher | 删 `NOTIFICATION_SOCKET_*`，反代指向 API；仅 publish-only 隔离时启用新发布 overlay |
| Assets Catalog / Source / Media | 退役 Catalog HTTP 与 `ASSETS_CATALOG_*`；按 `ASSETS_{VIDEO,IMAGE}_EXECUTOR` 与[媒体执行角色](./deploy/docker-compose#media-executor-provisioning)装配；自定义 S3/SFTP 走[Source 边界](./deploy/docker-compose#source-registered-io) |
| 独立 Inference Registry / Health / Probe | 合并指向同一私网 `inference:8768`，各用途 bearer / 窄 SQL LOGIN / GPU Redis / 签名文件继续分离；`registry_ingress` 能力与对应凭据已移除（ADR-0221），自定义配置须从 `INFERENCE_REQUIRED_CAPABILITIES` 删除该项 |
| Audit | 保持 Beat 与维护 worker（一次性 CLI 不替代定时归档） |

- **迁移与恢复授权顺序**：迁移 LOGIN 跑 `alembic upgrade head` →（采用 NOLOGIN owner 的库）跑 `psql -X -v ON_ERROR_STOP=1 … -f infra/docker/pg-module-owners-grants.sql`（含九用途迁移预览依赖的 Assets owner 校验）→ 安装普通运行档与各窄角色授权。隔离新库恢复须先撤销 PUBLIC 连接与 TEMP，再 `pg_restore --no-owner --no-privileges`，然后完整重放上述授权并核对运行 LOGIN 对私表 / 列 / 分区 / MV / 序列零有效权限，以及普通账号无法开封推理后端令牌。
- **保留历史 Recovery 邮件密文**：若旧内嵌 producer 由有效 JWT key 派生 Fernet key，先准备好应用仓库的 API 虚拟环境。离线操作时，将 `OLD_EFFECTIVE_JWT_FILE` 和 `RECOVERY_FERNET_FILE` 设为绝对路径，后者须是新文件。从应用仓库根目录运行下列命令，以 `0600` 创建派生密钥文件，再只读挂载给 sender 和恢复 producer。旧 JWT key 仅在导出端读取。

```bash
uv run --directory apps/api --no-sync python - "$OLD_EFFECTIVE_JWT_FILE" "$RECOVERY_FERNET_FILE" <<'PY'
import os
from pathlib import Path
import sys
from app.modules.identity.recovery_crypto import mail_key_from_secret
old_key = Path(sys.argv[1]).read_text(encoding="utf-8").removesuffix("\n")
mail_key = mail_key_from_secret(old_key)
with os.fdopen(os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="ascii") as stream:
    stream.write(mail_key + "\n")
PY
```

### 维护者日常环境另行迁移（M2c） {#daily-topology-cutover}

维护者日常主 checkout 的 M2c 原地迁移见[运行账本](https://github.com/YOAO-Labs/YOAO/blob/3b0b311966494cd095e6f21f2bd66f8251bcf34f/docs/plans/evidence/1795366269_platform-pluginization/full-m2b-run-ledger.md#m2c)；该结果不授权其他环境直接照搬。

### 演进迁移索引（`0115`–`0267`）

- **历史跨版注意**：
  - `0115`–`0117`、`0134`–`0139`、`0148`：工具单位归位（`0116` no-op downgrade）、视频追踪暂存（`0117` downgrade 丢待审候选）、原生 Mask 额度 / 幂等账本 / 局部审核 / 纠错租约。
  - `0173`–`0174`（员工项目角色迁移）：**`0174` 不可自动降级**，切换前先按[角色迁移 runbook](./runbooks/project-role-migration.md)审计并保留可恢复快照。
  - `bo0466`（任务编辑锁域切换）：无自动 downgrade，按[锁域切换 runbook](./runbooks/task-edit-lock-domain.md)停写排空后切换。
- **训练、数据集与存储（`0175`–`0267`）**：

| 迁移范围 | 核心能力与表族 | 升级后刷新 | 回退约束 |
| --- | --- | --- | --- |
| `0175`–`0189` | 训练版本 / 实验 / 回流 / 配方 / 预览 / 评估 / 谱系 / 搜索 / 主动选样 / 清理意图 | API、`default`/`export`/`cleanup` Worker、Beat；契约变化重建执行器与推理镜像 | 停领并保留产物，勿以降级替代资源结算 |
| `0190`–`0193` | 推理凭据修订、预测快照、分任务发布与自动策略 | API、预测 / 策略 Worker、Beat | 存在分割发布 / 策略时拒有损降级 |
| `0194`–`0205` | 内容身份、九用途绑定、存储位置、目录扫描、原地引用与周期同步 | API、`default`/`worker_direct` Worker、Beat | 先统一 `S3_ENDPOINT` 再跑[定位回填](/dev/concepts/storage-connections#内容身份与兼容回填)与[旧原件补算](/dev/concepts/storage-connections#显式补算旧托管原件)；非空禁降级 |
| `0206`–`0215` | 个人视图、质量检测、占用快照、原图缓存归属、位置访问维护 | API、`default`/`cleanup`/`ml` Worker、Beat | 未收尾访问禁按 TTL 强清 |
| `0216`–`0267` | 27 类对象归属、版本化预标输入、九用途切换、迁移清单/复制/窗口/封存/发布/切换、站点 Agent 与备用来源 | API 及全部存储消费 Worker、Beat | 逐项顺序与禁降级边界见[一致备份与隔离恢复演练](/ops/deploy/storage-recovery) |

### 插件市场、高级系统设置与通知渠道迁移（`bo0553`–`bo0574`）

- **`bo0553`–`bo0554`（运行时系统设置）**：扩展 `yoao_settings_v1` 覆盖范围至 37 项运行时动态参数；无停机迁移，升级后刷新 API 与全部 Worker（后续已移除插件出网白名单，统一改由 `PLUGIN_SECURITY_PROFILE` 控制）。
- **`bo0555`–`bo0557`（推理插件端口回收、性能统计过滤与服务池清理）**：`bo0555` 将 `ml_backend_registry (url)` 唯一索引改为排除 `retired` 插件的部分唯一索引；`bo0556` 将已退役/未启用插件移出性能统计；`bo0557` 清理历史遗留孤立插件服务池并启用活跃单实例池。
- **`bo0573`（本机 GPU 恢复）**：保存部署节点归属、期望运行状态与恢复意图。升级插件市场时保留这些状态，不能用普通部署权限替代已配对节点的身份。
- **`bo0574`（插件市场统一迁移）**：从 `bo0573` 一次升级。备份数据库并暂停旧版任务。旧 HTTP 格式适配器退役，删除旧端点及凭据；需要继续使用的格式请安装支持 stdio 的插件包。平台保存自定义插件目录，不再使用旧插件主机白名单。迁移不可逆，回滚必须恢复备份。迁移后按部署流程重放 `infra/docker/pg-module-owners-grants.sql` 和 `infra/docker/pg-ordinary-runtime-grants.sql`，运行 `infra/docker/pg-ordinary-runtime-verify.sql` 后同步刷新 API、Worker 和部署进程。
  - **全内置组织与个人通知通道**：`bo0558` 引入 `mode = 'builtin_personal'`（8 种内置个人公网 HTTPS 通道）与每用户加密凭据；`bo0574` 将组织级通知渠道（`feishu_dm`、`dingtalk_dm`、`wecom_dm`）切换为核心内置出站驱动（`mode = 'builtin_org'`），移除旧外部 HTTP/容器部署模式及旧组织通知私网/明文 HTTP 白名单键。升级后须同步清理旧环境变量（如旧通知主机白名单）与遗留外部通知插件容器。
  - **版本按需可用性、直连凭据原地更新与异步移除作业**：在 `yoao_inference_topology_v1` 中新增支持 `YOAO_EDITION`（`team` / `personal`）按需路由校验的锁定函数、直连服务原地更新凭据函数以及持久化插件异步移除作业表与读写函数（对应 `POST /installations/{id}/remove`、`GET /remove-jobs` 与 `POST /remove-jobs/{id}/recheck`）。
  - **训练器执行器自动核验、节点范围获准本地制品与试训身份绑定**：为 `yoao_learning_v1.trainer_plugins` 新增 `approved_artifact`（节点范围本地制品身份）与 `yoao_learning_v1.trainer_trial_jobs` 新增 `artifact_identity`，新增 `yoao_learning_v1.list_approved_local_trainer_artifacts(text,text)` 并在 `/api/v1/internal/training/claim` 与 `/api/v1/internal/training/previews/claim` 响应同步 `approved_local_plugins`；同时移除手工注册/核验接口（`POST /api/v1/admin/trainer-plugins` 与 `POST /api/v1/admin/trainer-plugins/{plugin_id}/qualify`）以及静态本地训练器配置（`TRAINING_LOCAL_PLUGINS_JSON`、`TRAINING_LOCAL_PLUGINS_FILE`、`local-plugins.json`），改为在线执行器动态发现（可选 `TRAINING_LOCAL_PLUGIN_ROOTS`）与试训自动核验（`POST /api/v1/admin/trainer-plugins/trials`）。升级后请从 `.env` 与执行器启动模板移除上述废弃变量并同步更新训练执行器。
  - **远端节点一次性配对、节点专属受限密钥与自动数据路由**：在 `yoao_inference_topology_v1` 新增 `remote_compute_nodes` 表与投影/状态流转函数，支持 `/api/v1/admin/remote-nodes/*` 一次性确认主机指纹、写入受限 Ed25519 公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`）并以 `YOAO_MASTER_KEY` 经 HKDF 派生的 `node_ssh_key_wrap` 子密钥加密保存私钥；同步移除旧临时 SSH 凭据保险库、`/ssh/fingerprint`、`/runners/ephemeral-credentials/{credential_id}/consume`、`reauth_preflight` 以及手工 `storage-host` / `authorize` / `disconnect` 数据通道端点，改为按实际执行位置优先探测 `direct_url`、仅在直连不可达时自动在已配对节点建立随机临时端口（`0`）受限反向隧道。升级后请同步更新宿主机 `plugin-deployer-runner.py` 及其依赖脚本（`plugin_ssh_deployer.py`、`plugin_data_channel.py`、`training_data_channel.py`），并将原有远端主机在插件市场完成一次性配对。

### 单根密钥切换、单一插件清单与网络策略升级 {#master-key-cutover}

**新装无需手配根密钥。** 裸机 Host、生产和 LAN Compose 都在宿主机 `<YOAO_DATA_DIR>/keys/master.key` 保存自动生成的密钥（`0600`）。API 容器内对应 `/var/lib/yoao/keys/master.key`。外管时只为 API 设置 `YOAO_MASTER_KEY` 或 `YOAO_MASTER_KEY_FILE` 其中一个。所有 API 副本共用同一来源。普通 Worker、Beat、部署器和插件都不应拿到根密钥。

首次启动允许 Compose 预先创建空挂载目录。**已有数据但缺少密钥时，不要清空目录来触发重新生成。** 先检查数据根、`keys/` 挂载和密钥来源。`keys/master.key.fingerprint` 只能用于核对，不能代替密钥。另按[文件位置与备份边界](./deploy/ml-backend-maintenance#artifact-paths)核对部署队列、各节点收据和在用制品。

#### 已有根密钥：备份和恢复

1. 暂停新作业，等待在途作业结束，停止 Beat、Worker、部署器、独立 Inference 和 API。保留原数据目录、配置和所有卷。若发现密钥缺失、存在多个来源或指纹不一致，停止升级，找回原件。**不要用新钥覆盖原密钥，也不要改库内指纹。**
2. 导出同一停写点的 PostgreSQL 与制品。使用默认 COPY 形式的 `pg_dump --format=plain`，保留 `public.system_settings`。制品归档须覆盖已安装包、权重、安装记录及恢复所需的运行数据，不要将密钥目录混入制品。将导出文件放在受限备份目录，另行保留对象存储的一致副本。
3. 记录并校验配套关系。以下示例使用生产 Compose；LAN Compose 同样使用 `--mode compose`。Host 将 `--mode compose --env-file .env.production --secrets-dir data/secrets` 换为 `--config` 和实际运行配置文件路径。

   ```bash
   python3 scripts/ops/yoao-init.py backup --mode compose \
     --env-file .env.production --secrets-dir data/secrets \
     --backup-dir /safe/credentials \
     --database-dump /safe/database.sql --artifacts-archive /safe/artifacts.tar
   ```

   备份工具用实际根密钥核对 SQL 导出中的指纹，并把两个导出文件的摘要绑定到凭据快照。**它不复制数据库或制品导出。** 必须同时保存三个路径，限制读取权限。外管根密钥不写入快照，须另外保管。
4. 在空环境恢复，先配置原外管密钥（如有），再运行以下命令。不要让目标环境指向源环境的可写目录。

   ```bash
   python3 scripts/ops/yoao-init.py restore --mode compose \
     --env-file .env.production --secrets-dir data/secrets \
     --backup-dir /safe/credentials \
     --database-dump /safe/database.sql --artifacts-archive /safe/artifacts.tar
   ```

   校验通过后工具只恢复凭据和配置。将同一份数据库导出导入空库，恢复同批制品和对象存储。先启动 API，确认指纹一致，再启动其余服务。实际试跑一个已保存的推理服务并测试通知投递。若回退，必须整套恢复，不能混搭数据或仅更换密钥。

#### 首次迁入单根密钥体系

此前仅用独立密钥加密的部署，先按原版本方式完整备份旧库、制品、配置和旧密钥，确认可恢复，再停机离线转换。仅当已确认从未使用过平台根密钥时，才由运维在密钥管理系统配置新的受控来源。已有根密钥必须复用原件。不要对缺钥或错钥的库执行转换来绕过指纹检查。

```bash
python3 scripts/ops/yoao-init.py w2-cutover --mode compose \
  --env-file .env.production --secrets-dir data/secrets --dsn "$DATABASE_URL" \
  --legacy-inference-key-file /secure/legacy-inference.key \
  --legacy-notification-key-file /secure/legacy-notification.key --json
```

核对 `fingerprint_persisted`、`verified_readback` 和 `marked_needs_reauth_ids`。如有需要重新授权的记录，重新保存并验证对应凭据。清除旧环境变量及挂载，重建使用单一 `manifest.json` 的插件实例，按上面的步骤制作第一套配套备份。只有受平台监督、仅监听回环地址的本机插件可省略令牌。容器和远端实例由平台单独注入 `YOAO_PLUGIN_TOKEN_FILE`，显式指定的文件无效时拒绝启动。

### 视频媒体处理与标注类型

视频元数据依赖镜像内 `ffmpeg`/`ffprobe`（Dockerfile 变化须重建 API 与 Worker 镜像），播放走[已核验原件范围读取](/api/guides/verified-content#视频原件准备与范围读取)；缺新版输出归属的历史派生经 `POST /api/v1/datasets/{dataset_id}/backfill-media` 重生。新轨迹标注默认写 `video_track_bbox`（兼容读旧 `video_bbox`）。

```bash
docker exec ai-annotation-platform-api-1 ffprobe -version
docker exec ai-annotation-platform-celery-worker-1 ffmpeg -version
docker logs ai-annotation-platform-celery-worker-1 --tail 200
```

## 回滚与数据集存储受控只读应用回退

- **常规回滚原则**：停写排空 → 备份现状 → 应用回退与 DB 降级分开处理（涉及内容身份 / 存储归属 / `0174` / `bo0466` 时保留新 schema，仅在含待降级迁移的升级版中执行经验证可逆的 `alembic downgrade <rev>`，禁用 `stamp`）。

### 数据集存储的受控只读应用回退

保留新 schema，停全部 API 写入 / Worker / Beat（禁止新旧应用并写或运行旧自动迁移入口），在独立内部维护入口用**只读数据库账号 + 只读对象账号**启动旧应用（入口拒写方法与 WS，且 `GET` 副作用受底层权限兜底）：

```sql
CREATE ROLE rollback_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
-- 交互式 \password rollback_reader 设密
GRANT CONNECT ON DATABASE annotation TO rollback_reader;
GRANT USAGE ON SCHEMA public TO rollback_reader;
GRANT SELECT ON users, projects, project_members, task_batches,
  datasets, dataset_items, project_datasets, tasks, annotations,
  predictions, image_pyramid_assets, task_dataset_item_links TO rollback_reader;
ALTER ROLE rollback_reader SET default_transaction_read_only = on;
```

- 禁授连接凭据 / 新来源表 SELECT，禁挂外部目录；对象只读账号仅授九桶 `ListBucket`/`GetBucketLocation` 及已核对旧托管对象 `GetObject`（禁 PUT / DELETE / 建桶 / 读取 `__aap_reference__/` 键）。
- 预期现象：无 Worker 时旧 `/health` 返 `503`；旧任务详情因 `SELECT FOR SHARE` 在只读事务返 `500`（不可为此放开写权限）；仅限有效 JWT（旧 API Key 写 `last_used_at` 不在只读范围）。切回前停旧进程、撤临时账号并复核两类原件读取。
