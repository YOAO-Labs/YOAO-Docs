---
title: 版本升级指南
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-22
---

# 版本升级指南

## 升级前准备与标准步骤

1. **读 CHANGELOG 并备份**：
   ```bash
   docker exec ai-annotation-platform-postgres-1 pg_dump -U user annotation > backup-$(date +%Y%m%d).sql
   ```
   同步备份 MinIO 九用途桶（版本化输入桶须保留 `VersionId`）、加密密钥与私有环境文件；通知用户进入维护窗口（当前不支持两版 API 并行滚动升级）。
2. **确认部署归属并停旧写入**：核对 checkout、Compose 项目、挂载与队列消费者，停止写入口并排空 API / Worker / Beat 在途任务。
3. **检查构建输入变化并更新代码**：
   ```bash
   git fetch --tags origin
   git diff <deployed-commit>..<target-tag> -- apps/api/pyproject.toml apps/api/uv.lock \
     apps/web/package.json pnpm-lock.yaml packages infra/docker \
     apps/*-backend/Dockerfile docker-compose*.yml
   ```
   共享包、依赖或 Dockerfile 变化时必须重建消费镜像（仅改挂载源码无需重建，但 Celery 不会热重载，环境变量变化须重建容器而非 `restart`）。
4. **先显式执行迁移**：以目标迁移连接运行 `alembic upgrade head`（确认单 head）。
   - 合并后迁移链为主线 `0190`–`0267` 接 `bo0190`–`bo0370`；Alembic 遇旧 backend-opt 数字谱系（如旧 `0366`/`0370`）会在 DDL 前拒绝，严禁用 `stamp` 绕过。
   - 从 Redis 导出锁升级至 PostgreSQL advisory lock 前，须先排空停止旧导出 worker（两类锁不互斥）。
5. **同步启动匹配版本并验证**：启动 API / 全部 Worker / Beat / Web 后验证健康（开发默认地址）：
   ```bash
   curl -f http://localhost:8000/health
   curl -f http://localhost:3000/
   # 查询版本与迁移头
   curl -s http://localhost:8000/health | jq .version
   docker exec ai-annotation-platform-api-1 alembic current
   ```

## 关键迁移门禁

<span id="native-owner-namespace-cutover" aria-hidden="true"></span>

### Native 数据库协调切换

1. 对照 `apps/api/alembic/sql/0474_owner_namespaces.json` 核对目标库 schema、专用账号与事务设置并备份。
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
| 独立 Inference Registry / Health / Probe | 合并指向同一私网 `inference:8768`，各用途 bearer / 窄 SQL LOGIN / GPU Redis / 签名文件继续分离 |
| Audit | 保持 Beat 与维护 worker（一次性 CLI 不替代定时归档） |

- **迁移与恢复授权顺序**：迁移 LOGIN 跑 `alembic upgrade head` →（采用 NOLOGIN owner 的库）跑 `psql -X -v ON_ERROR_STOP=1 … -f infra/docker/module-data-grants.sql`（含九用途迁移预览依赖的 Assets owner 校验）→ 安装普通运行档与各窄角色授权。隔离新库恢复须先撤销 PUBLIC 连接与 TEMP，再 `pg_restore --no-owner --no-privileges`，然后完整重放上述授权并核对运行 LOGIN 对私表 / 列 / 分区 / MV / 序列零有效权限，以及普通账号无法开封推理后端令牌。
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
| `0194`–`0205` | 内容身份、九用途绑定、存储位置、目录扫描、原地引用与周期同步 | API、`default`/`worker_direct` Worker、Beat | 先统一 `MINIO_ENDPOINT` 再跑[定位回填](/dev/concepts/storage-connections#内容身份与兼容回填)与[旧原件补算](/dev/concepts/storage-connections#显式补算旧托管原件)；非空禁降级 |
| `0206`–`0215` | 个人视图、质量检测、占用快照、原图缓存归属、位置访问维护 | API、`default`/`cleanup`/`ml` Worker、Beat | 未收尾访问禁按 TTL 强清 |
| `0216`–`0267` | 27 类对象归属、版本化预标输入、九用途切换、迁移清单/复制/窗口/封存/发布/切换、站点 Agent 与备用来源 | API 及全部存储消费 Worker、Beat | 逐项顺序与禁降级边界见[一致备份与隔离恢复演练](/ops/deploy/storage-recovery) |

### 插件市场、高级系统设置与通知渠道迁移（`bo0553`–`bo0580`）

- **`bo0553`–`bo0554`（运行时系统设置）**：扩展 `yoao_settings_v1` 覆盖范围至 37 项运行时动态参数；无停机迁移，升级后刷新 API 与全部 Worker（后续已移除插件出网白名单，统一改由 `PLUGIN_SECURITY_PROFILE` 控制）。
- **`bo0555`–`bo0557`（推理插件端口回收、性能统计过滤与服务池清理）**：`bo0555` 将 `ml_backend_registry (url)` 唯一索引改为排除 `retired` 插件的部分唯一索引；`bo0556` 将已退役/未启用插件移出性能统计；`bo0557` 清理历史遗留孤立插件服务池并启用活跃单实例池。
- **`bo0558` 与 `bo0576`（全内置组织与个人通知通道）**：`bo0558` 引入 `mode = 'builtin_personal'`（8 种内置个人公网 HTTPS 通道）与每用户加密凭据；`bo0576` 将组织级通知渠道（`feishu_dm`、`dingtalk_dm`、`wecom_dm`）切换为核心内置出站驱动（`mode = 'builtin_org'`），移除旧外部 HTTP/容器部署模式及旧组织通知私网/明文 HTTP 白名单键。升级后须同步清理旧环境变量（如旧通知主机白名单）与遗留外部通知插件容器；采用受限运行角色的部署在执行 `alembic upgrade head` 后，须同步重放更新后的 `infra/docker/m2b-runtime-grants.sql` 与 `infra/docker/module-data-grants.sql`。
- **`bo0578`（版本按需可用性、直连凭据原地更新与异步移除作业）**：在 `yoao_inference_topology_v1` 中新增支持 `YOAO_EDITION`（`team` / `personal`）按需路由校验的锁定函数、直连服务原地更新凭据函数以及持久化插件异步移除作业表与读写函数（对应 `POST /installations/{id}/remove`、`GET /remove-jobs` 与 `POST /remove-jobs/{id}/recheck`）。采用受限运行角色的部署在执行 `alembic upgrade head` 后，须同步重放更新后的 `infra/docker/m2b-runtime-grants.sql` 与 `infra/docker/module-data-grants.sql` 并验证 `infra/docker/ordinary-runtime-verify.sql`。
- **`bo0579`（训练器执行器自动核验、节点范围获准本地制品与试训身份绑定）**：为 `yoao_learning_v1.trainer_plugins` 新增 `approved_artifact`（节点范围本地制品身份）与 `yoao_learning_v1.trainer_trial_jobs` 新增 `artifact_identity`，新增 `yoao_learning_v1.list_approved_local_trainer_artifacts(text,text)` 并在 `/api/v1/internal/training/claim` 与 `/api/v1/internal/training/previews/claim` 响应同步 `approved_local_plugins`；同时移除手工注册/核验接口（`POST /api/v1/admin/trainer-plugins` 与 `POST /api/v1/admin/trainer-plugins/{plugin_id}/qualify`）以及静态本地训练器配置（`TRAINING_LOCAL_PLUGINS_JSON`、`TRAINING_LOCAL_PLUGINS_FILE`、`local-plugins.json`），改为在线执行器动态发现（可选 `TRAINING_LOCAL_PLUGIN_ROOTS`）与试训自动核验（`POST /api/v1/admin/trainer-plugins/trials`）。升级后请从 `.env` 与执行器启动模板移除上述废弃变量并同步更新训练执行器；采用受限运行角色的部署在执行 `alembic upgrade head` 后，须重放更新后的 `infra/docker/m2b-runtime-grants.sql`（向应用角色授予 `yoao_learning_v1.list_approved_local_trainer_artifacts(text,text)` 执行权限）与 `infra/docker/module-data-grants.sql`（归属 `learning_owner`），并运行 `infra/docker/ordinary-runtime-verify.sql` 验证。
- **`bo0580`（远端节点一次性配对、节点专属受限密钥与自动数据路由）**：在 `yoao_inference_topology_v1` 新增 `remote_compute_nodes` 表与投影/状态流转函数，支持 `/api/v1/admin/remote-nodes/*` 一次性确认主机指纹、写入受限 Ed25519 公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`）并以 `YOAO_MASTER_KEY` 经 HKDF 派生的 `node_ssh_key_wrap` 子密钥加密保存私钥；同步移除旧临时 SSH 凭据保险库、`/ssh/fingerprint`、`/runners/ephemeral-credentials/{credential_id}/consume`、`reauth_preflight` 以及手工 `storage-host` / `authorize` / `disconnect` 数据通道端点，改为按实际执行位置优先探测 `direct_url`、仅在直连不可达时自动在已配对节点建立随机临时端口（`0`）受限反向隧道。升级后请同步更新宿主机 `plugin-deployer-runner.py` 及其依赖脚本（`plugin_ssh_deployer.py`、`plugin_data_channel.py`、`training_data_channel.py`），并将原有远端主机在插件市场完成一次性配对；采用受限运行角色的部署在执行 `alembic upgrade head` 后，须重放更新后的 `infra/docker/m2b-runtime-grants.sql` 与 `infra/docker/module-data-grants.sql`，并运行 `infra/docker/ordinary-runtime-verify.sql` 验证。

### 单根密钥切换、单一插件清单与网络策略升级 {#master-key-cutover}

平台已将原先分散的 6+ 项手工密钥收口为单一根密钥 `YOAO_MASTER_KEY` / `YOAO_MASTER_KEY_FILE`（仅挂载给 `api`），所有插件统一使用 `manifest.json`（`yoao-extension-manifest/v1`）与单一令牌文件 `YOAO_PLUGIN_TOKEN_FILE`，并移除所有插件出网白名单（改由 `PLUGIN_SECURITY_PROFILE=default|strict` 与 `TRUSTED_INTERNAL_NETWORKS` 控制）：

1. **停写并备份现状**：停止 API、全部 Worker、Beat 与 `plugin-deployer` Runner，备份 PostgreSQL、旧密钥文件与私有配置：
   ```bash
   python3 scripts/ops/yoao-init.py backup --env-file .env.production --secrets-dir data/secrets --backup-dir /backup/yoao-secrets-$(date +%F)
   ```
2. **准备根密钥并执行离线重加密切换（`w2-cutover`）**：已有加密推理令牌或通知渠道凭据的存量部署，须在启动新 API 前离线运行 `w2-cutover`（按 HKDF-SHA256 重加密 `ml_backend_registry`、`notification_channels` 与 `user_notification_channel_bindings`，执行读回校验，将无法解密的历史记录标记为 `needs_reauth`，并将 `master_key_fingerprint` 写入 PostgreSQL `public.system_settings`）：
   ```bash
   # 生成 32 字节根密钥文件（0600，已有则复用）
   install -m 0600 /dev/null /secure/master.key
   python3 -c 'import secrets; print(secrets.token_urlsafe(32))' > /secure/master.key

   # 执行离线切换（按实际存量传入旧推理/通知密钥文件）
   python3 scripts/ops/yoao-init.py w2-cutover \
     --dsn "$DATABASE_URL" \
     --master-key-file /secure/master.key \
     --legacy-inference-key-file /secure/legacy-inference.key \
     --legacy-notification-key-file /secure/legacy-notification.key \
     --json
   ```
   - 核对输出 `ok: true`、`fingerprint_persisted: true` 与三张表的 `verified_readback` / `marked_needs_reauth_ids`（被标记 `needs_reauth` 的实例或通知渠道须在上线后由超管重新保存凭据）。
   - 新装环境无需运行 `w2-cutover`：若未显式设置 `YOAO_MASTER_KEY` / `YOAO_MASTER_KEY_FILE`，`api` 首次启动会原子创建 `0600` 的 `<YOAO_DATA_DIR>/master.key` 并写入数据库指纹；若数据库已存指纹与当前密钥不匹配，`api` 将拒绝启动。
3. **清理废弃配置与更新消费者挂载**：
   - 从 `.env` / Compose 移除已废弃变量（`INFERENCE_PLUGIN_ENCRYPTION_KEY*`、`NOTIFICATION_CHANNEL_ENCRYPTION_KEY*`、`TRAINING_EXECUTOR_TOKEN*`、`TRAINING_LEASE_SIGNING_KEY*`、`TRAINING_PREVIEW_LEASE_SIGNING_KEY*`、`PLUGIN_DEPLOYER_RUNNER_TOKEN*`、`PLUGIN_SCHEDULE_CAPABILITY_DIR`、`PLUGIN_CHANNEL_CAPABILITY_DIR`、`PLUGIN_LAN_POLICY_ENABLED`、`INFERENCE_PLUGIN_PRIVATE_HOST_ALLOWLIST`、`INFERENCE_PLUGIN_LOOPBACK_HOST_ALLOWLIST`、`PLUGIN_CATALOG_SOURCE_HOST_ALLOWLIST`、`PERSONAL_NOTIFICATION_EGRESS_HOST_ALLOWLIST`、`ML_MANAGED_BACKEND_URLS`、`ML_MANAGED_AUTH_DIR`、`YOAO_PLUGIN_AUTH_TOKEN_FILE`、`ROUTE_CONTROL_TOKEN*`、`BACKEND_AUTH_DIR`）。
   - 仅向 `api` 挂载 `YOAO_MASTER_KEY_FILE`（或 `YOAO_DATA_DIR`）；各非 API 消费者通过 `YOAO_DERIVED_CREDENTIAL_FILE` 只读读取 `<YOAO_DATA_DIR>/derived-capabilities/` 下对应的作用域能力文件（`celery-worker` 用 `schedule.cap`、`celery-worker-{gpu,cpu}` 用 `channel.cap`、`plugin-deployer` Runner 用 `deployer-runner.cap`）。
   - 推理插件镜像/进程同步更新为单清单 `manifest.json` 与 `YOAO_PLUGIN_TOKEN_FILE`（`YOAO_PLUGIN_*` / `ROUTE_REGISTRY_ID`）。
4. **备份与恢复 `master.key`**：`<YOAO_DATA_DIR>/master.key`（或显式 `YOAO_MASTER_KEY_FILE`）必须与 PostgreSQL 备份同代次妥善保管（可使用 `yoao-init.py backup` 与 `yoao-init.py restore` 校验恢复）。丢失 `master.key` 会导致 `api` 启动指纹校验失败且无法解密既有插件与通知凭据。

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
