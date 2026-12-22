---
audience: [ops, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-22
---

# 本机 ML 服务维护

系统设置「维护镜像与容器」仅面向本机 Compose 启用的五个官方服务：**Grounded SAM 2、SAM 3、YOLO、ONNXTools、RapidOCR**。五者均按部署固定的 manifest digest 拉取镜像（不从源码构建、不装第三方插件）；维护时会优雅停机（放行已接受推理与后台模型构建，清空空闲视频追踪会话与内存缓存），保留权重卷、数据库标注与 GPU fence 高水位。

认证、服务池与 GPU 许可原理见[模型服务接入、路由与认证](../../dev/concepts/ml-backend-routing-and-auth)。

### 控制协议切换

1. 盘点全部注册实例、服务池成员、镜像摘要与在途进程（含后台构建、视频会话、流式响应）；按旧协议停准入并取得每实例的物理关闭/排空回执（断线、取消、令牌过期或库内无活动行均不构成完成证明）。
2. API、Worker、协议 wheel、Plugin-SDK、全部受影响镜像与 Compose 注入须成组升级。迁移 `bo0469` 拒绝未结清的路由范围、尝试与控制操作，仅变更新回执 admission header，不改旧回执、签名密钥、audience 或代际。
3. 以匹配制品实测准入、请求、排空与旧头拒绝后再重开接流；无设备/实例实证的候选不得标为已采用。

## 首次接入与单一令牌配置

- 所有官方与第三方推理插件统一使用 `manifest.json`（`yoao-extension-manifest/v1`）与单一令牌文件 `YOAO_PLUGIN_TOKEN_FILE`。
- 权限与目录隔离：每个推理服务仅只读挂载自身 `0600` 令牌文件并设置 `YOAO_PLUGIN_TOKEN_FILE`（未设置时仅允许绑定回环地址本地开发调试，非回环地址启动即失败）；严禁将令牌目录或 Token 烘焙进镜像或提交 Git。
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
  --operations-dir /srv/ai-annotation-platform/data/backend-manager
```

- **Compose 文件列表必须与容器标签完全一致**：生产加传 `--compose-file .../docker-compose.prod.yml`，并按实际启用服务逐一传入 `docker-compose.ml-{gsam2,sam3,yolo,onnxtools,rapidocr}.yml`。程序固定读取生产 `.env.production` 或开发 `.env`，不支持任意 Compose 文件或临时命令。
- **队列目录**：API 的 `ML_BACKEND_OPERATIONS_DIR` 与 runner 的 `--operations-dir` 指向同一私有目录（容器 API 通过读写 bind 挂载；worker 不读），目录 `0700`、文件 `0600`，非 root API 与 runner 使用同一 UID。
- **常驻运行**：安装为 systemd 服务，设固定部署用户、`WorkingDirectory`、`UMask=0077` 及 `KillMode=process`（防停 runner 时误杀等待优雅退出的 Docker 客户端）；仅允许单实例持维护锁，维护期间勿停 runner。

## 安全校验与执行流程

仅 `super_admin` 可提交/查看任务；任务先写审计再入队，全局串行，前端仅展示固定阶段消息（不暴露宿主机输出、路径或密钥）。

1. **旧容器与新镜像预检**：核对旧容器 Compose project、目录、配置、持久挂载、单 worker Uvicorn PID 1、关闭钩子及受审 `gpu_lifecycle.py` SHA-256（Compose 对应变量：`GSAM2_LIFECYCLE_SHA256`、`SAM3_LIFECYCLE_SHA256`、`YOLO_LIFECYCLE_SHA256`、`ONNXTOOLS_LIFECYCLE_SHA256`、`RAPIDOCR_LIFECYCLE_SHA256`）。按 manifest digest 拉取新镜像，核对 RepoDigest，并以无网络无 GPU 短期容器验证安装包源码与关闭钩子；任一失败均不动旧容器。
2. **优雅停机与重建**：复核原容器 ID 后执行 `docker stop --signal SIGTERM --timeout -1`（官方保证永不转 SIGKILL；runner 跟踪超时默认 `1800s`，可由 `--phase-timeout` 调整，超时不杀容器）。确认正常退出后执行 `up -d --no-deps --no-build --force-recreate`，保留模型卷与 GPU fence/epoch/账本，完成后由平台重新探活验证新 `boot_id` 与推理。

## 中断恢复与日志

- 完整输出仅存于 `<operations-dir>/<任务 UUID>.log`（不返回浏览器），按日志保留策略清理。
- runner 重启不自动重放旧任务；未开始任务安全取消。停止阶段后失败、跟踪超时或执行中中断会阻塞新提交：须先在宿主机核实旧容器是否仍在退出、新容器与模型挂载状态（勿强杀在途推理），确认安全后停 runner 并以原命令附加 `--acknowledge-interrupted <任务 UUID>` 启动以解除队列阻塞，再由超管重新提交。程序不提供强杀、自动回滚或删数据选项。

## 隔离插件部署队列 {#plugin-queue}

Compose 只把部署队列挂载给 API。Runner 通过 HTTP 领取作业。使用本地队列时，只允许获准的同机 Runner 与 API 共享私有目录。不要把部署目录、Runner 令牌、安装收据或 Docker Socket 挂载给 Worker 和 Beat。

升级已有部署：

1. 先停 Beat，再等旧 Worker 结束当前任务并停止。暂停提交部署作业。保留原 Compose 项目名、`plugin_control_state` 卷和 Runner 的状态目录。不要复制出另一份可写队列，也不要执行 `down -v`。
2. 启动新 API。核对未决作业 ID、安装 ID、更新策略和数据通道代次。API 使用根密钥 `YOAO_MASTER_KEY`（未配置时新装自动在 `<YOAO_DATA_DIR>/master.key` 原子创建 `0600` 文件）在 `<YOAO_DATA_DIR>/derived-capabilities/` 下生成作用域能力文件（`schedule.cap`、`channel.cap`、`deployer-runner.cap`），重启时继续复用原派生结果。
3. 重建 Worker 并最后启动 Beat。检查 `default` 队列的更新任务能返回检查数量，批量推理能读取已授权样本。回退时也要先停止消费者。

手工部署时，仅向 `api` 注入 `YOAO_MASTER_KEY` / `YOAO_MASTER_KEY_FILE` 与 `YOAO_DATA_DIR`（严禁挂载给插件、普通 Worker 或远端节点）。为非 API 消费者按角色只读提供对应派生文件与 `YOAO_DERIVED_CREDENTIAL_FILE`：`default` Worker 指向 `schedule.cap`，`ml` 和 `ml.cpu` Worker 指向 `channel.cap`，宿主机部署器指向 `deployer-runner.cap`。这些消费者还需要 `PLUGIN_CONTROL_API_URL`（例如 `http://api:8000`，不带 `/api/v1`）。不要给 API 或 Beat 配置 `PLUGIN_CONTROL_API_URL`，Beat 不挂载任何派生能力文件或部署目录，也不要把 `YOAO_DERIVED_CREDENTIAL_FILE` 写入共享 `.env`。若授权缺失，请检查挂载和运行账号，不要放宽文件权限。环境变量过滤不能隔离同一系统账号下的进程。

## 与多节点插件部署器的边界

本页 `scripts/ops/ml-backend-runner.py` 仅负责维护本机 Compose 中固定的五个官方 ML 服务。若需在[插件市场](/plugins/manage/)对任意节点执行推理、训练器或第三方格式适配器容器部署、受控镜像构建与启停退役，请在目标宿主机运行独立的 `scripts/ops/plugin-deployer-runner.py`：

- **本地队列模式**：设置 API 的 `PLUGIN_DEPLOY_OPERATIONS_DIR` 并以 `--transport local --operations-dir ...` 启动。
- **远程多节点模式（推荐跨主机 GPU 节点）**：使用 `--transport http`（或用 `scripts/ops/bootstrap-remote-deployer.sh` 引导），无需共享目录或 `apps/api`。按 `--deployment-name` 隔离注册并显式绑定 `--allowed-image-hosts`、非 `host` 的 `--docker-network`、`--allowed-ports`、`--endpoint-host` 与 `0600` 权限 `--token-file`。构建镜像时另配置 `--allowed-build-roots`、`--allowed-git-hosts` 与 `--build-push-registries`。官方 uv 自动取包不要求配置根目录，手动选目录时须配置 `--allowed-build-roots`。
- 遇中断锁定时核实宿主机容器状态后，使用 `--acknowledge-job <任务 UUID>` 或调用 `POST /api/v1/admin/plugin-deployments/jobs/{job_id}/acknowledge` 解除节点锁定。

## 已配对远端节点与自动受限 SSH 通道 {#restricted-channel}

- 部署器须常驻，能访问平台 API 和目标 SSH 服务。升级时同步 `plugin_ssh_deployer.py`、`plugin_data_channel.py` 和 `training_data_channel.py`，安装 Paramiko。即使使用本地队列，也要配置 `--api-url` 与 `--token-file`。不要将部署器令牌交给模型或训练进程。
- 目标远端主机经 `/api/v1/admin/remote-nodes/*` 一次性确认主机指纹并安装节点专属受限 Ed25519 公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`），私钥由平台根密钥派生的 `node_ssh_key_wrap` 加密存储，Runner 仅在领取活动作业时拉取使用。宿主机或容器命名空间直连对象存储预签名 URL 可达时直接走 `direct_url` 且不打开反向隧道；仅在直连不可达时自动使用随机临时端口（`remote_bind_port=0`）建立仅限回环的受限反向转发，不开放整个管理 API。桥接容器通过目标机的 `docker exec` 在容器内建立回环监听，不能把宿主机的回环地址当作容器地址。探测所在的宿主机或容器须提供 `python3`。
- 训练节点须已安装有效槽位并关联已配对远端节点。旧节点升级执行器后重新配置槽位，使监督器能读取当前的控制地址；平台自动管理临时转发端口，无须手动编辑槽位文件或重启正在训练的进程。
- 若目标主机指纹发生变化，平台立即置为 `fingerprint_mismatch` 并暂停全部操作，须核实主机后重新配对；解除配对会立即作废本地私钥、断开推理/训练通道与输入授权，并验证移除远端 `authorized_keys` 条目（远端离线时标为 `cleanup_pending` 并给出手工清理命令）。若 Runner 退出或心跳失效，先恢复部署器，再在[插件市场](/plugins/manage/inference-install#remote-inputs)触发探测恢复，不要手工修改通道状态或把端口监听当作读写成功。
