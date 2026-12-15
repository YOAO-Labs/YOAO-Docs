---
audience: [ops, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-15
---

# 本机 ML 服务维护

系统设置「维护镜像与容器」仅面向本机 Compose 启用的五个官方服务：**Grounded SAM 2、SAM 3、YOLO、ONNXTools、RapidOCR**。五者均按部署固定的 manifest digest 拉取镜像（不从源码构建、不装第三方插件）；维护时会优雅停机（放行已接受推理与后台模型构建，清空空闲视频追踪会话与内存缓存），保留权重卷、数据库标注与 GPU fence 高水位。

认证、服务池与 GPU 许可原理见[模型服务接入、路由与认证](../../dev/concepts/ml-backend-routing-and-auth)。

### 控制协议切换

1. 盘点全部注册实例、服务池成员、镜像摘要与在途进程（含后台构建、视频会话、流式响应）；按旧协议停准入并取得每实例的物理关闭/排空回执（断线、取消、令牌过期或库内无活动行均不构成完成证明）。
2. API、Worker、协议 wheel、Plugin-SDK、全部受影响镜像与 Compose 注入须成组升级。迁移 `bo0469` 拒绝未结清的路由范围、尝试与控制操作，仅变更新回执 admission header，不改旧回执、签名密钥、audience 或代际。
3. 以匹配制品实测准入、请求、排空与旧头拒绝后再重开接流；无设备/实例实证的候选不得标为已采用。

## 首次接入与认证同步

- 升级 API、启用中的 Backend 镜像与 Compose 凭据挂载。API 启动先创建/复用 `ML_MANAGED_AUTH_DIR` 下各服务私有文件再同步环境注册项（旧镜像握手失败时本地文件保留且 API 仍可启动，但旧镜像不可视作已接入认证）。
- 权限与目录隔离：API 对凭据父目录可写，各 Backend 仅只读挂载自身子目录并设 `BACKEND_AUTH_DIR`（旧名 `AAP_BACKEND_AUTH_DIR` 已弃用，须随 Compose 同代升级）；worker 无需读取。非 root API 需与目录同属主；严禁将目录或 Token 烘焙进镜像或提交 Git。
- 升级后由超管在「设置 → 系统设置 → ML 服务认证与维护」初始化并同步认证，再做健康检查。已有手动 Token 保留；YOLO 的 `YOLO_MANAGED_MODELS_TOKEN` 优先于通用手动值与文件默认值。
- 同步按实例事务提交（认证变更 + 审计记录同事务），后续实例失败不回滚已成功实例；再次初始化或容器重建不会轮换持久目录中的 Token；改 `.env` 手动 Token 或挂载需重建目标容器。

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

## 与多节点插件部署器的边界

本页 `scripts/ops/ml-backend-runner.py` 仅负责维护本机 Compose 中固定的五个官方 ML 服务。若需在[插件市场](/plugins/manage/)对任意节点执行推理、训练器或通知渠道插件容器部署、受控镜像构建与启停退役，请在目标宿主机运行独立的 `scripts/ops/plugin-deployer-runner.py`：

- **本地队列模式**：设置 API 的 `PLUGIN_DEPLOY_OPERATIONS_DIR` 并以 `--transport local --operations-dir ...` 启动。
- **远程多节点模式（推荐跨主机 GPU 节点）**：使用 `--transport http`（或用 `scripts/ops/bootstrap-remote-deployer.sh` 一键引导），无需共享目录或 `apps/api`，仅依赖 Docker 与 `yoao` SDK，按 `--deployment-name` 隔离注册并显式绑定 `--allowed-image-hosts`、非 `host` 的 `--docker-network`、`--allowed-ports`、`--endpoint-host` 与 `0600` 权限 `--token-file`；需在前端构建镜像时另显式配置 `--allowed-build-roots`、`--allowed-git-hosts` 与 `--build-push-registries`。
- 遇中断锁定时核实宿主机容器状态后，使用 `--acknowledge-job <任务 UUID>` 或调用 `POST /api/v1/admin/plugin-deployments/jobs/{job_id}/acknowledge` 解除节点锁定。
