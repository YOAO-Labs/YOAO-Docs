---
audience: [ops, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 本机 ML 服务维护与插件部署器运维

本页覆盖两类推理与插件运维链路：
1. **集中插件部署器与远端节点（推荐）**：通过 `scripts/ops/plugin-deployer-runner.py` 托管推理插件（容器或独立 `uv` 进程）、训练器与第三方格式适配器，并在插件市场 `/plugins/deployers` 与 `/remote-nodes` 集中管理部署主机、部署任务和 SSH 远端节点（见 ADR-0221，团队版与个人版统一通过插件接入推理服务）。
2. **本机 Compose 官方 ML 维护程序**：系统设置「维护镜像与容器」仅面向本机 Compose 手工运行的五个官方服务（**Grounded SAM 2、SAM 3、Ultralytics YOLO、ONNXTools、RapidOCR**），按部署固定 manifest digest 拉取镜像并优雅重建（放行已接受推理与后台模型构建，清空空闲视频追踪会话与内存缓存），保留权重卷、数据库标注与 GPU fence 高水位。

认证、服务池与 GPU 许可原理见[模型服务接入、路由与认证](../../dev/concepts/ml-backend-routing-and-auth)。

### 控制协议切换

1. 盘点全部注册实例、服务池成员、镜像摘要与在途进程（含后台构建、视频会话、流式响应）；按旧协议停准入并取得每实例的物理关闭/排空回执（断线、取消、令牌过期或库内无活动行均不构成完成证明）。
2. API、Worker、协议 wheel、Plugin-SDK、全部受影响镜像与 Compose 注入须成组升级。迁移 `bo0469` 拒绝未结清的路由范围、尝试与控制操作，仅变更新回执 admission header，不改旧回执、签名密钥、audience 或代际。
3. 以匹配制品实测准入、请求、排空与旧头拒绝后再重开接流；无设备/实例实证的候选不得标为已采用。

## 首次接入与单一令牌配置

- 所有官方与第三方推理插件统一使用 `manifest.json`（`yoao-extension-manifest/v1`）与单一令牌文件 `YOAO_PLUGIN_TOKEN_FILE`。
- 只有受平台监督、仅监听回环地址的本机插件可省略令牌。容器和远端实例由平台单独注入 `YOAO_PLUGIN_TOKEN_FILE`，显式指定的文件无效时拒绝启动。不要将令牌目录打入镜像或提交到 Git。
- 接入或更新令牌后，由超管在「模型市场 → 注册管理」或插件市场「连接已有服务」填入对应 Bearer 令牌并执行健康检查（`/health` 公开，`/setup`、`/predict`、`/control/*` 与 `/v1/yoao-routing/*` 统一校验该单一令牌）。修改容器令牌挂载须重建目标容器。

## 部署宿主机维护程序

API 无 Docker socket，仅写维护请求队列；实际容器操作由宿主机 `ml-backend-runner.py` 执行（未安装或心跳过期时界面禁用维护）。先在前台验证命令（替换为实际部署绝对路径与固定 Compose project 名）：

```bash
cd /srv/ai-annotation-platform
apps/api/.venv/bin/python scripts/ops/ml-backend-runner.py \
  --root /srv/ai-annotation-platform \
  --project ai-annotation-platform \
  --compose-file /srv/ai-annotation-platform/docker-compose.yml \
  --compose-file /srv/ai-annotation-platform/docker-compose.ml.yml \
  --operations-dir /srv/ai-annotation-platform/data/control/backend-manager
```

- **Compose 文件列表必须与容器标签完全一致**：生产加传 `--compose-file .../docker-compose.prod.yml`（按需加 `infra/compose/docker-compose.hostvols.yml`），并按实际启用服务逐一传入外部 `YOAO-Plugins` 的 `docker-compose.ml-{gsam2,sam3,yolo,onnxtools,rapidocr}.yml`（其中 YOLO 插件目录已统一为 `ultralytics-yolo`）。程序固定读取生产 `.env.production` 或开发 `.env`，不支持任意 Compose 文件或临时命令。
- **队列目录**：默认使用 `<YOAO_DATA_DIR>/control/backend-manager/`。生产 Compose 把宿主目录挂到 API 容器的 `/var/lib/yoao/control/backend-manager`。若通过 `ML_BACKEND_OPERATIONS_DIR` 改了宿主目录，给 Runner 的 `--operations-dir` 传同一宿主路径，不要传容器路径。目录权限设为 `0700`，文件设为 `0600`。非 root API 与 Runner 使用同一 UID。
- **常驻运行**：安装为 systemd 服务，设固定部署用户、`WorkingDirectory`、`UMask=0077` 及 `KillMode=process`（防停 runner 时误杀等待优雅退出的 Docker 客户端）；仅允许单实例持维护锁，维护期间勿停 runner。

## 安全校验与执行流程

仅 `super_admin` 可提交/查看任务；任务先写审计再入队，全局串行，前端仅展示固定阶段消息（不暴露宿主机输出、路径或密钥）。

1. **旧容器与新镜像预检**：核对旧容器 Compose project、目录、配置、持久挂载、单 worker Uvicorn PID 1、关闭钩子及受审 `yoao_plugin_sdk.inference.runtime.gpu_lifecycle`（`ManagedGpuLifecycle`）SHA-256（Compose 对应变量：`GSAM2_LIFECYCLE_SHA256`、`SAM3_LIFECYCLE_SHA256`、`YOLO_LIFECYCLE_SHA256`、`ONNXTOOLS_LIFECYCLE_SHA256`、`RAPIDOCR_LIFECYCLE_SHA256`）。按 manifest digest 拉取新镜像，核对 RepoDigest，并以无网络无 GPU 短期容器验证安装包源码与关闭钩子；任一失败均不动旧容器。
2. **优雅停机与重建**：复核原容器 ID 后执行 `docker stop --signal SIGTERM --timeout -1`（官方保证永不转 SIGKILL；runner 跟踪超时默认 `1800s`，可由 `--phase-timeout` 调整，超时不杀容器）。确认正常退出后执行 `up -d --no-deps --no-build --force-recreate`，保留模型卷与 GPU fence/epoch/账本，完成后由平台重新探活验证新 `boot_id` 与推理。

## 中断恢复与日志

- 完整输出仅存于 `<operations-dir>/<任务 UUID>.log`（不返回浏览器），按日志保留策略清理。
- runner 重启不自动重放旧任务；未开始任务安全取消。停止阶段后失败、跟踪超时或执行中中断会阻塞新提交：须先在宿主机核实旧容器是否仍在退出、新容器与模型挂载状态（勿强杀在途推理），确认安全后停 runner 并以原命令附加 `--acknowledge-interrupted <任务 UUID>` 启动以解除队列阻塞，再由超管重新提交。程序不提供强杀、自动回滚或删数据选项。

## 隔离插件部署队列 {#plugin-queue}

Compose 只把部署队列挂载给 API。Runner 通过 HTTP 领取作业。使用本地队列时，只允许获准的同机 Runner 与 API 共享私有目录。不要把部署目录、Runner 令牌、安装收据或 Docker Socket 挂载给 Worker 和 Beat。

升级已有部署：

1. 先停 Beat，再等旧 Worker 结束当前任务并停止。暂停提交部署作业。保留原 Compose 项目名、`plugin_control_state` 卷和 Runner 的状态目录。不要复制出另一份可写队列，也不要执行 `down -v`。
2. 用原根密钥启动 API，核对数据库指纹、未决作业 ID、安装 ID、更新策略和数据通道代次。密钥缺失或指纹不符时，先[恢复配套备份](../upgrade-guide#master-key-cutover)，不要启动消费者。
3. 重建 Worker 并最后启动 Beat。检查 `default` 队列的更新任务能返回检查数量，批量推理能读取已授权样本。回退时也要先停止消费者。

默认 Worker 只读调度凭据和通知解密密钥；GPU 与 CPU 推理 Worker 只读输入通道凭据；独立 Inference 只读推理解密密钥。Beat 不接收插件凭据。非 root 部署器只读自己的部署凭据。调度、通道和部署进程通过 `PLUGIN_CONTROL_API_URL` 访问 API（如 `http://api:8000`，不含 `/api/v1`）。不要给 Beat 或 API 设置这个地址。权限不足时检查启动账号、挂载和命名空间，不要共享整个派生目录。

## 集中插件部署器、部署任务与远端节点 {#plugin-deployer}

上文 `scripts/ops/ml-backend-runner.py` 仅负责维护本机 Compose 中固定的五个官方 ML 服务。在[插件市场](/plugins/manage/)对任意本机或远端节点执行推理插件（容器 / 独立 `uv` 进程）、训练器或第三方格式适配器部署、受控镜像构建与启停退役，统一在目标宿主机运行 `scripts/ops/plugin-deployer-runner.py`：

### 1. 本机与远端部署器启动

- **本机受管模式（生产/LAN 推荐）**：叠加 `infra/compose/docker-compose.plugin-deployer.yml`（为容器注入 `host.docker.internal` 与 `yoao-plugins` bridge 网络，**不向容器暴露 Docker Socket**），在宿主机安装非 root systemd 单元 `infra/systemd/yoao-plugin-deployer.service.in`。单元通过 `ExecStartPre` 执行 `plugin-deployer-runner.py --transport http --preflight-only` 预检，再以 `--transport http` 领取作业，凭据默认读取 `<YOAO_DATA_DIR>/capabilities/deployer/deployer-runner.cap`（`YOAO_DEPLOYER_CAP_FILE`）。
- **本地队列模式（开发/同机直连）**：同机 API 和部署器默认共享 `<YOAO_DATA_DIR>/control/plugin-deployer/`。自定义时，把 API 的 `PLUGIN_DEPLOY_OPERATIONS_DIR` 和部署器的 `--transport local --operations-dir <目录>` 指向同一私有目录。不要与维护程序的 `control/backend-manager/` 混用。
- **远程多节点模式（跨主机 GPU 节点）**：使用 `--transport http`（或用 `scripts/ops/bootstrap-remote-deployer.sh` 引导），无需共享目录或 `apps/api`。按 `--deployment-name` 隔离注册并显式绑定 `--allowed-image-hosts`、非 `host` 的 `--docker-network`、`--allowed-ports`（默认 `18100-18120`）、`--endpoint-host` 与 `0600` 权限凭据（优先使用集中配对下发的 `--node-credential-file`，与 `--token-file` 互斥）。构建镜像时另配置 `--allowed-build-roots`、`--allowed-git-hosts` 与 `--build-push-registries`。官方 `uv` 自动取包不要求配置根目录，手动选目录时须配置 `--allowed-build-roots`。
- 独立安装请用 `--sdk-wheel-or-dir` 传入与部署器配套的 `yoao-sdk` wheel。插件自身需要的 `yoao-plugin-sdk` 是另一个包。若使用候选构建，请按提交和制品摘要核对，不要仅比较版本号。在没有源码目录的环境中用 `python -I` 检查契约导入，再检查部署器 `--help`，最后确认服务和心跳。

### 2. 集中管理部署主机与部署任务（`/plugins/deployers`）

超级管理员可在插件市场「部署器」与「部署任务」页集中运维全部节点与任务：

- **部署主机配对、巡检与凭据轮换/吊销**：
  - `POST /api/v1/admin/plugin-deployments/nodes/pair` 配对新部署主机或轮换节点凭据，`GET /nodes` 列出已登记部署节点。
  - `POST /api/v1/admin/plugin-deployments/nodes/{deployment}/check` 与 `/onboard` 执行就绪检查和节点纳管。
  - `POST /api/v1/admin/plugin-deployments/nodes/{node_id}/revoke` 吊销失效或退役部署器的节点凭据。
- **部署任务分页查询、异常核查与终态清理**：
  - `GET /api/v1/admin/plugin-deployments/jobs` 按 `deployment`（节点）、`catalog_id`（插件）、`status`（`queued`/`running`/`succeeded`/`failed`/`interrupted`）和 `requires_inspection` 分页检索全部部署记录。
  - SSH 或本机作业在启动阶段中断且找不到匹配收据时，重启部署器不会解除 `requires_inspection`。可从任务列表直接进入异常实例核对原作业、安装 ID 和目标机进程，按[恢复或清理步骤](/plugins/manage/inference-install#instance-recovery)处置；确认无遗留实例或资源占用后，通过界面或 `POST /api/v1/admin/plugin-deployments/jobs/{job_id}/acknowledge`（或 Runner `--acknowledge-job <任务 UUID>`）解除锁定。
  - 已结束的终态任务支持按条删除（`DELETE /jobs/{job_id}`）或按选定 ID / 条件批量清理（`POST /jobs/prune`）；进行中或处于 `requires_inspection` 锁定状态的任务返回 `409` 拒绝删除。

### 3. 历史 `uv` 插件实例迁移（`migrate_uv_plugin_instances.py`）

将早期 Runner 托管的 `uv` 推理插件实例迁至统一的 `uv` 源码安装与离线 wheelhouse 契约时，须在挂载了平台操作队列目录与全部 Runner 状态根（含 SSH 控制端状态根）的主机使用 `apps/api/.venv/bin/python` 运行，且每次复跑复用同一私有 `0700` `--backup-root`（必须位于状态根和队列目录之外）：

```bash
# 1. 只读盘点待迁移 uv 实例
apps/api/.venv/bin/python scripts/ops/migrate_uv_plugin_instances.py inventory \
  --api-url https://app.example.com --api-token-file /secure/admin.token \
  --operations-dir /var/lib/yoao/control/plugin-deployer \
  --state-root /var/lib/yoao/plugins/state \
  --backup-root /secure/uv-migration-backup

# 2. 通过平台更新 API 顺序执行切换（仅 Runner 修改在运进程）
apps/api/.venv/bin/python scripts/ops/migrate_uv_plugin_instances.py migrate \
  --api-url https://app.example.com --api-token-file /secure/admin.token \
  --operations-dir /var/lib/yoao/control/plugin-deployer \
  --state-root /var/lib/yoao/plugins/state \
  --backup-root /secure/uv-migration-backup

# 3. 出现未收尾异常时按待决清单回退
apps/api/.venv/bin/python scripts/ops/migrate_uv_plugin_instances.py restore \
  --api-url https://app.example.com --api-token-file /secure/admin.token \
  --operations-dir /var/lib/yoao/control/plugin-deployer \
  --state-root /var/lib/yoao/plugins/state \
  --backup-root /secure/uv-migration-backup \
  --backup-manifest /secure/uv-migration-backup/<manifest>.json
```

## 宿主机与 SSH 端点的文件位置 {#artifact-paths}

从实例详情取得安装 ID，先区分部署器所在主机与实际运行插件的主机。HTTP 部署器的状态保存在运行它的节点上。通过 SSH 部署时，两端分别保存控制记录和运行文件。地址直连不会接管外部服务的目录。

### 先确定数据根和缓存根

| 运行方式 | 数据根 `YOAO_DATA_DIR` |
| --- | --- |
| 源码开发 | 默认是仓库根目录下的 `./data`。 |
| 生产和 LAN Compose | 宿主机默认 `./data`。API 容器内固定为 `/var/lib/yoao`，按子目录分别挂载，不挂整个宿主数据根。 |
| 裸机 Host | `YOAO_RUNTIME_CONFIG` 中的 `data_dir`。程序、缓存和临时文件分别使用 `program_dir`、`cache_dir`、`tmp_dir`。 |
| 独立启动的部署器 | 优先使用 `YOAO_DATA_DIR`，未设置时取 `$XDG_DATA_HOME/yoao` 或 `~/.local/share/yoao`。 |

`YOAO_CACHE_DIR` 只放可重新获取的缓存，默认是 `$XDG_CACHE_HOME/yoao` 或 `~/.cache/yoao`。裸机 Host 使用配置中的 `cache_dir`。官方插件目录快照在 `plugin-catalog/`，可用 `PLUGIN_CATALOG_CACHE_DIR` 单独指定。演示素材在 `seed-assets/` 和 `nuscenes-mini/`，Host 的 uv 缓存在 `uv/`。**不要把插件收据、在用权重或训练状态当作可丢弃缓存。**

### 平台宿主机

下表的相对路径从数据根起算。命名卷由 Docker 管理，不对应同名宿主目录。

| 内容 | 默认位置与权限 |
| --- | --- |
| 根密钥 | `keys/master.key`（`0600`），指纹文件为 `keys/master.key.fingerprint`。生产和 LAN Compose 只把 `keys/` 挂给 API。外管密钥见[配套备份与恢复](../upgrade-guide#master-key-cutover)。 |
| 角色凭据 | `capabilities/` 下按 `schedule`、`channel`、`notification`、`inference`、`deployer` 分开。部署器读取 `capabilities/deployer/deployer-runner.cap`。Compose 用独立卷分发其余角色的凭据。 |
| 插件部署队列 | `control/plugin-deployer/`。生产和 LAN Compose 用 `plugin_control_state` 卷挂到 API 的 `/var/lib/yoao/control/plugin-deployer`，宿主部署器通过 HTTP 领取作业。 |
| 格式适配器制品 | `control/plugin-deployer/format-adapter-artifacts/`（或 `FORMAT_ADAPTER_ARTIFACTS_DIR`）。生产和 LAN Compose 用 `format_adapter_artifacts` 卷挂到 `/var/lib/yoao/format-adapter-artifacts`，API 读写，`celery-worker` 与 `celery-worker-export` 只读。 |
| 分析库 | `analytics/analytics.duckdb`。生产 Compose 绑定宿主 `analytics/`，LAN 用 `duckdb` 卷。两者都挂到 `/var/lib/yoao/analytics`，同步 Worker 可写，API 只读。 |
| 本机训练 | `training/` 保存槽位配置、令牌和运行状态。生产和 LAN Compose 把它挂到 API 的 `/var/lib/yoao/training`。 |
| 裸机 Host | `secrets/` 保存服务凭据。`host/logs/` 存日志，`host/tool-bin/` 存工具入口，只有 Beat 在 `host/celery/` 写入 `beat-schedule`。 |

在 Docker 宿主机运行 <code v-pre>docker inspect --format '{{json .Mounts}}' &lt;容器名&gt;</code>，核对 `Type`、`Source`、`Destination` 和 `RW`。不要打印完整环境。

`DATA_ROOT` 仅控制 [hostvols 指定的基础设施卷](./docker-compose#host-volumes)。LAN 部署还需保护 `YOAO_PRODUCTION_STATE_DIR` 和 `caddy_data` 等独立卷。备份数据库时同时保留[对象存储及原件版本](./storage-recovery)。

### 部署器和插件实例

`<状态根>` 默认是部署器所在机器的 `<YOAO_DATA_DIR>/plugins/state/`。独立运行时，`--state-root` 优先于 `PLUGIN_DEPLOYER_STATE_ROOT`。默认允许读取的本地构建包目录是状态根同级的 `packages/`，可用 `--allowed-build-roots` 限定其他目录。

| 运行位置 | 路径与内容 |
| --- | --- |
| 本机容器 | `<状态根>/inst-<12位随机串>/` 内有 `receipt.json`、实例环境文件和 `data/`。后者挂到容器 `/var/lib/yoao-plugin`。镜像由本机 Docker 管理。 |
| 本机独立 Python | `<状态根>/uv-<12位随机串>/` 内有 `receipt.json`、`venv/`、`data/` 和 `logs/plugin.log`。用收据核对安装 ID，不能把随机目录名当作安装 ID。 |
| 本机共享制品 | `<状态根>/artifact-cache/` 保存 `index.json`、`blobs/sha256/<摘要>` 和 `uv-packages/<摘要>.archive` 及同名 `.unpacked` 目录。手动指定的包仍在获准的原路径。 |
| SSH 安装的控制端 | `<状态根>/<安装 ID>/receipt.json` 记录安装状态，`<状态根>/ssh-targets/<安装 ID>.json` 记录目标。 |
| SSH 目标机 | 在 SSH 登录账号的 `~/.local/share/yoao/plugins/instances/<安装 ID>/` 下查 `launch-meta.json` 和 `data/`。容器使用 `container.env`，镜像归远端 Docker。独立 Python 使用 `venv/`、`logs/plugin.log` 和 `pid`。 |
| SSH 目标机共享制品 | `~/.local/share/yoao/plugins/packages/` 保存安装包与解包目录，`~/.local/share/yoao/plugins/weights/` 保存共享权重。实例实际使用的权重在 `instances/<安装 ID>/data/models/`。 |

配对公钥写入目标账号的 `~/.ssh/authorized_keys`，私钥由平台加密保存。不要复制平台根密钥到 SSH 目标机。升级时保留两端收据、安装目录和队列。共享缓存中的包和权重可能仍被其他安装引用，应走卸载流程释放引用，不能直接清空。

### 训练节点与槽位 {#ssh-训练节点}

查看槽位的 `TRAINING_STATE_DIR` 确认实际运行目录。每个槽位使用独立目录。重启时沿用原目录，不要删除锁文件或把多个槽位指向同一目录。

| 配置方式 | 槽位 `.env` 和 `.token` | 默认状态根 |
| --- | --- | --- |
| 本机自动配置 | `<YOAO_DATA_DIR>/training/slots/<节点>/` | `<YOAO_DATA_DIR>/training/state/` |
| SSH 自动配置 | `~/.local/share/yoao/training/slots/<节点>/` | `/var/lib/yoao/training/state/`，无权创建时使用 `~/.local/share/yoao/training/state/` |
| 手动安装命令 | `/var/lib/yoao/training/slots/` | `/var/lib/yoao/training/state/` |

SSH 执行器从目标机已有的 `<仓库>/apps/training-executor/.venv` 启动。`TRAINING_NODE_REMOTE_REPO_ROOT` 可指定首选仓库，其他候选为 `/opt/yoao`、`~/.local/share/yoao` 和 `~/yoao`。用户服务位于 `~/.config/systemd/user/`。

训练冻结包和正式产物属于 `training` 用途绑定的对象存储，不能仅备份槽位目录。只读 SFTP 来源和[站点 Agent](./site-agents)不使用 SSH 插件安装目录，原件由来源方保管。

## 已配对 SSH 远端节点与自动受限通道 {#restricted-channel}

超级管理员可在「智能与模型 → 远端节点」（`/remote-nodes`）统一管理所有 SSH 目标主机，部署、构建与训练表单共享该节点清单（只有一个合格目标时自动选中；已选目标失效时保留选择并阻断误提交，前往补充节点后可继续原表单）：

- 部署器须常驻，能访问平台 API 和目标 SSH 服务。升级时同步 `plugin_ssh_deployer.py`、`plugin_data_channel.py` 和 `training_data_channel.py`，安装 Paramiko。即使使用本地队列，也要配置 `--api-url` 与 `--token-file` / `--node-credential-file`。不要将部署器令牌交给模型或训练进程。
- 目标远端主机经 `/api/v1/admin/remote-nodes/*` 支持一次性密码、私钥或手动命令配对（`/fingerprint` 探测指纹 → `/pair` 或 `/{node_id}/re-pair` 写入受限 Ed25519 公钥 `restrict,port-forwarding,permitlisten="127.0.0.1:*"` → 手动模式经 `/{node_id}/confirm-pair` 验证；刷新页面后待确认命令仍保留，无需重新发证）。私钥由平台根密钥派生的 `node_ssh_key_wrap` 加密存储，Runner 仅在领取活动作业时拉取使用。重复配对同一节点会自动淘汰旧代次同前缀公钥。
- 宿主机或容器命名空间直连对象存储预签名 URL 可达时直接走 `direct_url` 且不打开反向隧道；仅在直连不可达时自动使用随机临时端口（`remote_bind_port=0`）建立仅限回环的受限反向转发，不开放整个管理 API。桥接容器通过目标机的 `docker exec` 在容器内建立回环监听，不能把宿主机的回环地址当作容器地址。探测所在的宿主机或容器须提供 `python3`。
- 训练节点须已安装有效槽位并关联已配对远端节点。旧节点升级执行器后重新配置槽位，使监督器能读取当前的控制地址；平台自动管理临时转发端口，无须手动编辑槽位文件或重启正在训练的进程。
- 若目标主机指纹发生变化，平台立即置为 `fingerprint_mismatch` 并暂停全部操作，须核实主机身份后执行 `re-pair` 重新配对；解除配对（`/{node_id}/unpair`）会立即作废本地私钥、断开推理/训练通道与输入授权，并验证移除远端 `authorized_keys` 条目（远端离线时标为 `cleanup_pending`，可通过 `/{node_id}/cleanup-command` 获取手工清理命令并在完成后调用 `/{node_id}/mark-cleaned` 闭环）。若 Runner 退出或心跳失效，先恢复部署器，再在[插件市场](/plugins/manage/inference-install#remote-inputs)触发探测恢复，不要手工修改通道状态或把端口监听当作读写成功。
