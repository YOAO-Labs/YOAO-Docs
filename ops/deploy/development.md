---
audience: [dev, ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 开发部署（本地）

> 支持两种本地开发形态：**本机无 Docker 直连（默认，`pnpm setup` + `pnpm dev:up`）**与 **Docker Compose 开发栈（`pnpm setup:compose`，基础设施与 Celery 进容器，API 与 Web 跑宿主机）**。生产部署见[生产部署](/ops/deploy/docker-compose)，两态代码差异见[运行环境形态](/dev/concepts/runtime-environments)。

## 1. 运行形态

- **本机无 Docker 直连（推荐）**：通过 `pnpm setup` 自动完成子模块、依赖、凭据、本机 PostgreSQL 16+ / Redis 7+ / S3（`rustfs`、`minio` 或 `seaweedfs`）初始化、Alembic 迁移、6 个受限角色授权与幂等注入默认本地超管（`admin` / `123456`），并写入 `~/.local/share/yoao-dev/host/runtime.json`；日常用 `pnpm dev:up` / `pnpm dev:status` / `pnpm dev:logs <service>` / `pnpm dev:down` 管理宿主机 API、8 个带 `bwrap` 隔离的 Celery worker 与单实例 Beat，另起 `pnpm dev:web`（端口被占用时指定 `PORT=3002 pnpm dev:web`）。
- **Docker Compose（`docker-compose.yml`）**：`postgres :5432`、`redis :6379`、`rustfs :9000/:9001`（默认 RustFS 1.1.0，S3 兼容）、`mailpit :1025/:8025`、8 类 Celery worker 与单实例 `celery-beat`（9 个服务共用构建镜像 `${YOAO_API_IMAGE:-yoao-api:local}`；如需在容器内复用宿主机 `known_hosts`，在 `.env` 设置 `SSH_KNOWN_HOSTS_FILE=~/.ssh/known_hosts`，留空默认只读挂载 `/dev/null` 拒绝未知主机）。其中 `celery-worker-jobs-recovery` 使用镜像内的源码，其余 7 类 worker 和 Beat 挂载 `./apps/api:/app`；宿主机另起 `uvicorn :8000 --reload` 与 `vite :3000`。

> 开发端口默认绑本机，切勿暴露公网（见[端口暴露与网络安全](/ops/deploy/network-security)）。

## 2. 启动步骤

<span id="development-cold-start" aria-hidden="true"></span>

### 2.0 一键初始化（推荐）

全新本机环境优先使用统一引导脚本：

```bash
pnpm setup:check        # 检查宿主机工具（含 libvips / ffmpeg / bwrap / PG / Redis / S3）
pnpm setup              # 默认：无 Docker 本机直连初始化
pnpm dev:up             # 启动宿主机 API + Celery + Beat
pnpm dev:web            # 启动前端开发服务器
```

若要使用 Docker Compose 托管基础设施与 Celery，执行 `pnpm setup:compose` 后直接运行 `docker compose up -d --build --wait`，再按 2.3 / 2.4 启动宿主机 API 与 Web。以下 2.1–2.4 保留手动分步冷启动细节以便排障。

### 2.1 首次启动基础设施

仅用于全新本地环境；已有拆分栈先看[升级门禁](/ops/upgrade-guide#split-topology-upgrade)，多 worktree 并行使用 `pnpm dev:worktree`。

从 `.env.example` 创建 `.env`，先仅起基础设施，避免 worker 在未授权数据库上启动：

```bash
docker compose up -d --wait postgres redis rustfs mailpit
```

- **Mailpit**：只收不发（`http://localhost:8025`）；`identity-mail-v2` 用 `mailpit:1025`，宿主机 SMTP 测试用 `localhost:1025`。`monitoring` profile 默认关闭。
- **共享 S3（RustFS / MinIO）与历史数据**：共用 S3 实例时为开发 API/Celery 配仅限开发桶的 `S3_ACCESS_KEY`/`S3_SECRET_KEY`，勿用应用凭据重建共享服务，也勿将旧 `miniodata` 卷直接挂载给 RustFS；有历史数据时核对宿主 `S3_ENDPOINT`、容器 `S3_ENDPOINT_DOCKER`（默认 `rustfs:9000`）与 Vite `S3_PROXY_TARGET`（浏览器 `/minio` 代理需与签名 Host 匹配），且为导出桶授予 `s3:GetBucketVersioning`（即使未开版本控制）。

### 2.2 迁移、授权与启动 worker

准备普通应用 LOGIN（宿主 `DATABASE_URL` 连回环、容器 `DATABASE_URL_DOCKER` 连 `postgres:5432`）与独立迁移 LOGIN（`MIGRATION_DATABASE_URL`）：

```bash
(cd apps/api && uv sync --locked --extra test && uv run alembic upgrade head)
```

按[受限 Jobs 账号初始化](./docker-compose#jobs-recovery-provisioning)与[媒体执行角色](./docker-compose#media-executor-provisioning)完成授权（可通过 `docker compose exec postgres sh -c 'exec psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` 设置密码），配置容器可达的 `JOBS_DISPATCH_DATABASE_URL_FILE`、`JOBS_PUBLICATION_DATABASE_URL_FILE`、`ASSETS_CELERY_VIDEO_DATABASE_URL_FILE`、`ASSETS_CELERY_IMAGE_DATABASE_URL_FILE`，再启动 worker 与 Beat：

```bash
docker compose up -d --wait
docker compose ps celery-worker-jobs-recovery celery-beat
```

> `celery-worker-jobs-recovery` 仅消费 `jobs.recovery`，凭据缺失或混用将启动失败；其余服务不挂载 claim 文件。

已有开发库先按[数据库迁移入口](../upgrade-guide#baseline)确认所属迁移链。旧开发库须备份后改用独立空库。若迁移新增 SQL 函数，还需为现有运行角色应用部署清单中的新增授权。普通 API 账号使用 `infra/docker/pg-ordinary-runtime-grants.sql` 中的函数清单，`infra/docker/pg-ordinary-runtime-verify.sql` 可核验最终权限。按[升级指南](../upgrade-guide)选择与本库所有者模型对应的脚本。

更新后端依赖时，重新同步宿主虚拟环境，再用当前项目的 Compose 文件和环境文件重建 worker 与 Beat 镜像并重新创建容器。仅修改挂载的 Python 代码时，重启其消费者即可。Jobs 恢复进程的源码变更同样需要重建镜像。

### 2.3 启动 API（宿主机）

将同一 publication LOGIN 的宿主可达 DSN 写入私有文件 `HOST_JOBS_PUBLICATION_FILE`，仅对 API 子进程覆盖：

```bash
JOBS_PUBLICATION_DATABASE_URL_FILE="$HOST_JOBS_PUBLICATION_FILE" pnpm dev:api
```

- `pnpm dev:api` 先跑 Alembic 再启动 `uvicorn --reload`；默认 `ENVIRONMENT=development`，测试 seed 路由默认关闭（仅 Playwright 隔离库设 `E2E_SEED_ENABLED=true`）。
- 安装或更新 editable 共享包后必须重启 Uvicorn **父进程**（热重载子进程会继承旧 `sys.path`）。macOS 主 checkout 若由 `local.ai-annotation-platform.api` LaunchAgent 管理，核对 `WorkingDirectory`/`ProgramArguments` 后执行 `launchctl kickstart -k "gui/$(id -u)/local.ai-annotation-platform.api"`，并验证 `/health/db`、`/health/redis`、`/health/minio`。

### 2.4 启动 Web（宿主机）

通过 systemd 向局域网设备提供工作台时，先在主检出运行 `pnpm --filter web build:lan`，再启动 `yoao-development-web.service`。服务在 3000 端口提供预编译页面，并继续代理 API、WebSocket 与对象存储。更新前端后重新运行构建命令，成功后刷新页面即可使用新版本。普通组件开发可在另一个端口运行 `PORT=3001 pnpm dev:web` 使用热更新。

单独运行热更新开发服务器：

```bash
pnpm install
pnpm dev:web
```

- Vite 运行在 `:3000`，将 `/api` `/ws` 反代至 `127.0.0.1:8000`（前端 API base 硬编码同源 `/api/v1`，**不读 `VITE_API_URL`**）。
- 通过局域网 HTTP 地址访问工作台时，`/api` 代理需保留浏览器请求的 `Host`（含端口），以便视频播放接口校验同源。对象存储的 `/minio` 代理使用签名时的存储主机名。
- 未在系统设置覆盖 `frontend_base_url` 时，需将 `FRONTEND_BASE_URL` 设为 `http://localhost:3000`，确保邀请/重置链接正确。
- 多 worktree 并行请使用 `pnpm dev:worktree`（需后台任务加 `--with-worker`，见[独立工作树开发环境](/dev/how-to/worktree-environments)）。

### 2.5 首个 super_admin

无 Docker 直连模式运行 `pnpm setup` 时会自动幂等创建默认本地超管（`admin` / `123456`，仅限本机开发）。Compose 模式冷启动或需要自定义账号时，手动运行初始化脚本（首个普通注册用户不会自动成为管理员）：

```bash
cd apps/api
ADMIN_EMAIL=dev@example.com \
ADMIN_PASSWORD='set-a-strong-one' \
ADMIN_NAME='本地管理员' \
uv run python -m scripts.bootstrap_admin
```

随后访问 `http://localhost:3000` 登录。

## 3. 改动后重启速查

| 改动                                 | 操作                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------- |
| `apps/api/app/**`（API 进程）        | 自动 reload                                                                 |
| `apps/api/app/workers/**`            | `docker restart ai-annotation-platform-celery-worker-1`（Celery 无 reload） |
| 新增 Alembic 迁移                    | `uv run alembic upgrade head`（改到 worker 代码同上 restart）               |
| `apps/web/src/**`                    | 手动开发服务器自动热更新；主检出 systemd 服务运行 `pnpm --filter web build:lan` 后刷新                                                                    |
| `.env` 运行期变量                    | 重启对应进程 / `docker compose up -d` 重建容器                              |
| `pyproject.toml` / `uv.lock`         | `uv sync --locked` 并重启 API 父进程；worker 容器需重建                     |
| `package.json` / `pnpm-lock.yaml`    | `pnpm install`                                                              |

### 主开发环境存储配置保护与定时重启 {#development-restart}

仅用于已完成[本地冷启动](#development-cold-start)的 Linux 用户级 systemd 主 checkout（worktree / 拆分栈 / 生产不接入）。支持通过 `deployment-manifest.json` 指定 Compose 项目名（兼容历史 `ai-annotation-platform` 与新命名 `yoao-development`）及可选 `shared_network`。日常维护通过受管入口保护已登记的存储位置身份（例如 `172.17.0.1:9000`），防止在网络波动或冷启动后误将 API、`yoao-development-assets-source.service`、Web `/minio` 代理或 Celery Worker 改写为 `127.0.0.1:9000`、`localhost:9000`、`rustfs:9000` 或 `minio:9000`：

1. 安装或升级宿主保护包装器、部署清单、带 `FreeBind=yes` 的网桥 socket 模板与基础容器自启覆盖层（`infra.yml` / `workers-restart.override.yml` 的 `restart: unless-stopped`，不触碰 GPU 推理插件容器）：

```bash
python3 scripts/ops/development-restart.py \
  --project-dir "$(pwd)" \
  --state-dir ~/.local/state/ai-annotation-platform/development-restart \
  --install-host-guard
loginctl enable-linger "$USER"
```

2. 运行只读诊断，核对数据库 `yoao_assets_storage_v1.location_metadata` / `purpose_bindings`（在 `SET TRANSACTION READ ONLY` 中通过主检出 `apps/api/.venv/bin/python` 探针读取，不加载根 `.env` 单例）、systemd drop-in、叶子进程 `/proc/<pid>/environ`、Compose 展开与容器实况，以及两步通道就绪状态（先核对本机网卡已分配目标 IP 与监听归属，再发真实 HTTP 健康检查）：

```bash
~/.local/bin/ai-annotation-platform-dev-restart --check
~/.local/bin/ai-annotation-platform-dev-restart --ensure-channels
```

3. **日常更新与显式配置修复的边界**：
   - **普通更新 / 定时重启**（`~/.local/bin/ai-annotation-platform-dev-restart`）：对存储配置严格只读。遇到 `scope_mismatch`、`identity_drift` 或 `dependency_unavailable` 时直接报错退出并保留健康运行中的服务，绝不自动改址或写入环境文件。
   - **显式存储配置修复**（`--repair-storage-config`）：仅在确认数据库权威位置后手动触发。在 `~/.local/state/ai-annotation-platform/development-runtime/storage-guard/generations/` 下备份并原子发布非密钥配置代次，通过 `zz-storage-guard.conf`（含 `ExecStartPre` 完整性校验）固化 API、`assets-source`、Web 与 Worker 的存储身份变量，清理受管 drop-in 与本地环境文件中的重复存储赋值（保留凭据文件，不改仓库 `.env` / `.env.local`），按 `assets-source -> api -> web` 顺序重启宿主机服务并仅按登记的 Compose 分组重建受影响 Worker（禁止重建共享 `rustfs`/`minio`/`postgres`/`redis`）。如需回退且目标代次仍匹配当前数据库身份，可执行 `--rollback-storage-config <generation_id>`（绝不自动回滚数据库）。
   - **正式存储迁移**：本保护工具仅固化既有已登记位置与冷启动恢复；跨存储迁出、新环境首次登记与生产变更仍走正式存储迁移流程。

4. **存量数据读回验收**：在 `~/.local/state/ai-annotation-platform/development-runtime/deployment-manifest.json` 登记人工核验过的非敏感存量任务样本（`verification_samples`）及权限为 `0600` 的受限 `tasks:read` 只读 API Key 路径（`read_only_api_key_file`），执行端到端读回校验并落盘无密钥维护回执：

```bash
~/.local/bin/ai-annotation-platform-dev-restart --verify-stock-data
```

验收依次核对 `yoao-development-assets-source.service` 健康、经 `original-identity` 与 `original` 流式读回存量原图并比对字节数与 SHA-256、经真实 Web `http://127.0.0.1:3000/minio/...` 校验浏览器预签名 `Host` 匹配，以及 6 个存储 Worker 的 `StartedAt` 与容器内只读 S3 探针；缺少样本或只读 Key 失效时报告 `unverified`，绝不退化为仅凭健康探活放行。

5. 启用每日定时重启并检查：

```bash
systemctl --user daemon-reload
systemctl --user enable --now yoao-development-restart.timer
systemctl --user list-timers yoao-development-restart.timer
journalctl --user -u yoao-development-restart.service -n 30 --no-pager
```

每日北京时间 04:00 仅在存储诊断通过的前提下重启开发 `assets-source`、API、Web、Celery worker 与 Beat（不重建镜像、不迁移、不重启基础设施）。部署维护前在状态目录创建 `maintenance` 文件并执行 `flock ~/.local/state/ai-annotation-platform/development-restart/restart.lock true` 等待在途重启结束，结束后删除标记；停用执行 `systemctl --user disable --now yoao-development-restart.timer`。

## 4. 本地使用 SDK / CLI

```bash
yoao login --url http://localhost:8000 --api-key ak_...
# 或环境变量
export YOAO_BASE_URL=http://localhost:8000
export YOAO_API_KEY=ak_...
```

> 跨机远程连接必须改走 HTTPS 并确保 presigned URL 对外可达，见[端口暴露与网络安全](/ops/deploy/network-security)。

## 5. 关停

```bash
pnpm dev:down           # 本机直连模式：停止宿主机 API / Celery / Beat
docker compose down     # Compose 模式：停容器，保留数据卷
docker compose down -v  # Compose 模式：同时删除数据卷（清空 PG / RustFS，慎用）
```

单跑的宿主 `pnpm dev:api` / `pnpm dev:web` 直接 `Ctrl-C`。

## 6. 凭据邮件投递

API 默认内嵌 Identity 签发与查询。若需结合 Mailpit 测试真实发信，按[邮件配置](./docker-compose#production-mail)准备 MailV2/Settings LOGIN 与 Fernet key，在独立 `IDENTITY_OWNER_ENV` 中设 `IDENTITY_MAIL_SMTP_HOST=mailpit`、`IDENTITY_MAIL_SMTP_PORT=1025`、`IDENTITY_MAIL_SMTP_FROM` 及 secret 文件路径，再启动：

```bash
docker compose --env-file .env --env-file "$IDENTITY_OWNER_ENV" \
  -f docker-compose.yml -f infra/compose/docker-compose.identity.yml up -d --build --wait identity-mail-v2
```

邮件进程使用 API 镜像单独启动。默认连接 Compose 的 `default` 网络，使用 LAN 共享网络时设 `IDENTITY_MAIL_NETWORK=shared`。打开 Mailpit 后，从管理界面发送 SMTP 测试邮件即可核对投递。

## 相关

- [运行环境形态](/dev/concepts/runtime-environments)
- [生产部署](/ops/deploy/docker-compose)
- [端口暴露与网络安全](/ops/deploy/network-security)
