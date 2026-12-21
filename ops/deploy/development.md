---
audience: [dev, ops]
type: how-to
status: stable
last_reviewed: 2026-12-17
---

# 开发部署（本地）

> 开发态特征：**基础设施与 Celery 进容器，API（`uvicorn --reload`）与 Web（`vite` HMR）跑宿主机**。生产部署见[生产部署](/ops/deploy/docker-compose)，两态代码差异见[运行环境形态](/dev/concepts/runtime-environments)。

## 1. 运行形态

- **宿主机**：`uvicorn :8000 --reload`（改 Python 业务码自动重载）、`vite :3000`（HMR，反代 `/api` `/ws` → `127.0.0.1:8000`）。
- **Docker Compose（`docker-compose.yml`）**：`postgres :5432`、`redis :6379`、`minio :9000/:9001`、`mailpit :1025/:8025`、8 类 Celery worker 与单实例 `celery-beat`。其中 `celery-worker-jobs-recovery` 使用镜像内的源码，其余 7 类 worker 和 Beat 挂载 `./apps/api:/app`。

> 开发端口默认绑本机，切勿暴露公网（见[端口暴露与网络安全](/ops/deploy/network-security)）。

## 2. 启动步骤

<span id="development-cold-start" aria-hidden="true"></span>

### 2.1 首次启动基础设施

仅用于全新本地环境；已有拆分栈先看[升级门禁](/ops/upgrade-guide#split-topology-upgrade)，多 worktree 并行使用 `pnpm dev:worktree`。

从 `.env.example` 创建 `.env`，先仅起基础设施，避免 worker 在未授权数据库上启动：

```bash
docker compose up -d --wait postgres redis minio mailpit
```

- **Mailpit**：只收不发（`http://localhost:8025`）；`identity-mail-v2` 用 `mailpit:1025`，宿主机 SMTP 测试用 `localhost:1025`。`monitoring` 与 `gpu*` profile 默认关闭。
- **共享 MinIO / 历史数据**：共用 MinIO 时为开发 API/Celery 配仅限开发桶的 `MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY`，勿用应用凭据重建共享服务；有历史数据时核对宿主 `MINIO_ENDPOINT`、容器 `MINIO_ENDPOINT_DOCKER` 与 Vite `MINIO_PROXY_TARGET`（浏览器 `/minio` 代理需与签名 Host 匹配），且为导出桶授予 `s3:GetBucketVersioning`（即使未开版本控制）。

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

已有开发库升级时，迁移账号运行 `alembic upgrade head`。若迁移新增 SQL 函数，还需为现有运行角色应用部署清单中的新增授权。普通 API 账号使用 `infra/docker/m2b-runtime-grants.sql` 中的函数清单，`infra/docker/ordinary-runtime-verify.sql` 可核验最终权限。按[升级指南](../upgrade-guide)选择与本库所有者模型对应的脚本。

更新后端依赖时，重新同步宿主虚拟环境，再用当前项目的 Compose 文件和环境文件重建 worker 与 Beat 镜像并重新创建容器。仅修改挂载的 Python 代码时，重启其消费者即可。Jobs 恢复进程的源码变更同样需要重建镜像。

### 2.3 启动 API（宿主机）

将同一 publication LOGIN 的宿主可达 DSN 写入私有文件 `HOST_JOBS_PUBLICATION_FILE`，仅对 API 子进程覆盖：

```bash
JOBS_PUBLICATION_DATABASE_URL_FILE="$HOST_JOBS_PUBLICATION_FILE" pnpm dev:api
```

- `pnpm dev:api` 先跑 Alembic 再启动 `uvicorn --reload`；默认 `ENVIRONMENT=development`，测试 seed 路由默认关闭（仅 Playwright 隔离库设 `E2E_SEED_ENABLED=true`）。
- 安装或更新 editable 共享包后必须重启 Uvicorn **父进程**（热重载子进程会继承旧 `sys.path`）。macOS 主 checkout 若由 `local.ai-annotation-platform.api` LaunchAgent 管理，核对 `WorkingDirectory`/`ProgramArguments` 后执行 `launchctl kickstart -k "gui/$(id -u)/local.ai-annotation-platform.api"`，并验证 `/health/db`、`/health/redis`、`/health/minio`。

### 2.4 启动 Web（宿主机）

通过 systemd 向局域网设备提供工作台时，先在主检出运行 `pnpm --filter web build:lan`，再启动 `aap-development-web.service`。服务在 3000 端口提供预编译页面，并继续代理 API、WebSocket 与对象存储。更新前端后重新运行构建命令，成功后刷新页面即可使用新版本。普通组件开发可在另一个端口运行 `PORT=3001 pnpm dev:web` 使用热更新。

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

首个用户不会自动成为管理员，首次部署后手动初始化：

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

### 本机开发服务定时重启 {#development-restart}

仅用于已完成[本地冷启动](#development-cold-start)的主 checkout（worktree / 拆分栈 / 生产不接入）：

1. 运行 `pnpm --filter web build:lan`，按 `infra/systemd/aap-development-{api,web}.service.in` 安装用户服务（替换 `@PROJECT_DIR@`、`@NODE_BIN_DIR@`）。
2. 将 `scripts/ops/development-restart.py` 装到 `~/.local/lib/ai-annotation-platform/`，由 `~/.local/bin/ai-annotation-platform-dev-restart` 传入 `--project-dir` 与 `--state-dir ~/.local/state/ai-annotation-platform/development-restart`。
3. 安装 `infra/systemd/aap-development-restart.{service,timer}` 到 `~/.config/systemd/user/`，启用 linger 后验证：

```bash
systemctl --user daemon-reload
~/.local/bin/ai-annotation-platform-dev-restart --check
systemctl --user start aap-development-restart.service
systemctl --user enable --now aap-development-restart.timer
systemctl --user list-timers aap-development-restart.timer
journalctl --user -u aap-development-restart.service -n 30 --no-pager
```

每日北京时间 04:00 仅重启开发 API、Web、Celery worker 与 Beat（不重建、不迁移、不重启基础设施）。部署维护前在状态目录创建 `maintenance` 文件并执行 `flock ~/.local/state/ai-annotation-platform/development-restart/restart.lock true` 等待在途重启结束，结束后删除标记；停用执行 `systemctl --user disable --now aap-development-restart.timer`。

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
docker compose down     # 停容器，保留数据卷
docker compose down -v  # 同时删除数据卷（清空 PG / MinIO，慎用）
```

宿主 `pnpm dev:api` / `pnpm dev:web` 直接 `Ctrl-C`。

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
