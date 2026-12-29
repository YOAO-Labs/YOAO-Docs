---
title: 本地开发环境搭建
audience: [dev]
type: tutorial
status: stable
last_reviewed: 2026-12-29
---

# 本地开发

支持**本机无 Docker 直连（默认）**与 **Docker Compose** 两种本地开发形态：默认由 `scripts/ops/yoao-host.py` 在宿主机直接托管 API、Celery worker 与 Beat（配合本机 PostgreSQL、Redis 与 S3 兼容存储），Web 通过 Vite 热重载；也可选择 Compose 托管基础设施与 Celery。在线学习另配独立 `training-executor`。

## 前置依赖

- **通用依赖**：Node.js `>= 22`（`.nvmrc` / `engine-strict`）、pnpm `>= 10`（或启用 `corepack`）、Python `3.11 / 3.12` + [uv](https://docs.astral.sh/uv/)、`ffmpeg`、`libvips`（宿主机直接处理大图金字塔时需要）、Linux `bubblewrap`（`bwrap`，用于宿主机 Worker 凭据隔离）；推荐安装 [pre-commit](https://pre-commit.com/)。
- **本机无 Docker 直连（默认）**：本机安装 PostgreSQL `>= 16`、Redis `>= 7` 与 S3 兼容服务（`rustfs`、`minio` 或 `seaweedfs`）；无 `sudo` 权限时也可通过 `pixi` + 静态 `rustfs` 装到 `~/.local/share/yoao-dev-infra/`（引导脚本会自动探测该目录）。
- **Docker Compose 模式（可选）**：Docker + Compose v2。

## 一次性初始化（Setup）

使用统一引导命令完成环境校验、子模块（`TrackEval`）、API / SDK 虚拟环境同步（默认对齐 Python 3.12，按 `uv.lock` 从 PyPI 解析锁定的 `yoao-plugin-sdk`）、前端依赖与 `codegen`、`scripts/ops/yoao-init.py` 凭据生成、数据库迁移、6 个 PostgreSQL 受限角色授权以及默认本地超级管理员注入（对象存储环境变量统一使用 `S3_*` 前缀，见[环境变量参考](../reference/env-vars)）：

```bash
pnpm setup:check        # 仅检查宿主机前置工具与依赖
pnpm setup              # 默认：本机无 Docker 直连初始化（含拉起本机 PG/Redis/S3、幂等注入默认超管 admin / 123456 并生成 yoao-host 配置）
```

如需改用 Docker Compose 托管基础设施与 Celery，执行：

```bash
pnpm setup:compose
```

- `pnpm setup` / `pnpm setup:compose` 会在迁移与授权完成后复用 `apps/api/scripts/bootstrap_admin.py` 幂等注入默认本地超级管理员（邮箱 `admin`、密码 `123456`、姓名 `超级管理员`）；可通过 `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME`（或 `--admin-email` / `--admin-password` / `--admin-name`）自定义，或传 `--skip-admin` 跳过。后续继续运行 `scripts/bootstrap_admin.py` 或 `scripts/seed.py` 时均自动兼容，不会覆盖已有账号密码。

手动分步冷启动（含受限 Jobs / 媒体角色 SQL 授权细节）见[本地冷启动](/ops/deploy/development#development-cold-start)，切勿在未配受限凭据前直接起完整栈。

<span id="orca-工作树初始化" aria-hidden="true"></span>

## Orca 多工作树初始化（Worktree）

Orca 初始化脚本会复用源 checkout 已校验的插件制品，或从固定的官方发布下载。各工作树分别创建 API 和 SDK 虚拟环境，并生成自己的 API 类型。手动执行初始化时使用以下命令。

```bash
orca worktree create --name my-task --agent codex --setup skip --json
cd /path/to/new-worktree
ORCA_ROOT_PATH="/path/to/source-checkout" ORCA_WORKTREE_PATH="$PWD" bash scripts/orca-worktree-setup.sh
python3 scripts/tests/test-orca-worktree-setup.py
```

随后运行 `pnpm dev:worktree`（需后台任务加 `-- up --with-worker`；后台/Agent 模式加 `-- up --with-worker --detach --json`）即可自动隔离库、Redis、十个 bucket 与端口，详见[独立工作树开发环境](../how-to/worktree-environments)。

## 日常启动流

### 1. 本机无 Docker 直连（默认）

完成 `pnpm setup` 后，由 `yoao-host.py` 统一管理 API（`:8000`）、8 个独立节点名 Celery worker 与单实例 Beat：

```bash
pnpm dev:up             # 启动宿主机 API + Celery Worker + Beat（compact 并发）
pnpm dev:web            # 另开终端启动前端热重载 → http://localhost:3000（端口被占用时加 PORT=3002）
pnpm dev:status         # 查看全部宿主机服务存活状态与日志路径
pnpm dev:logs api       # 查看指定服务脱敏日志（如 api / celery-worker）
pnpm dev:down           # 停止全部宿主机应用进程
```

仅调试单个 FastAPI 进程（不带 Celery）时，也可直接运行 `pnpm dev:api`（带 `--reload`）。

### 2. Docker Compose 模式（可选）

仅用于已完成 `pnpm setup:compose` 或手动冷启动的 Compose 开发库（`HOST_JOBS_PUBLICATION_FILE` 指向宿主 API 受限 DSN 文件，无需 claim 凭据）：

```bash
docker compose up -d --build --wait
JOBS_PUBLICATION_DATABASE_URL_FILE="$HOST_JOBS_PUBLICATION_FILE" pnpm dev:api   # 终端 1
pnpm dev:web                                                                    # 终端 2 → http://localhost:3000
docker compose ps celery-worker celery-worker-gpu celery-worker-cpu celery-worker-export \
  celery-worker-image-pyramid celery-worker-gpu-control celery-worker-maintenance \
  celery-worker-jobs-recovery celery-beat
```

- Celery 不热重载代码，改 `apps/api/app/workers/` 后在直连模式执行 `pnpm dev:down && pnpm dev:up`，在 Compose 模式执行 `docker compose restart <worker>`。可选模块与进程矩阵见[部署矩阵](/ops/deploy/docker-compose#module-process-selection)。
- 实时 Swagger：`http://localhost:8000/docs`；静态 API 参考：[/api/](/api/)。

## 准备演示数据（可选） {#demo-data}

仅限开发或 staging（脚本拒绝 production）：

```bash
(cd apps/api && uv run python scripts/seed.py)
```

首次运行会下载约 4 GB 的 nuScenes mini 到 `<YOAO_CACHE_DIR>/nuscenes-mini/`。缓存根未配置时，使用 `$XDG_CACHE_HOME/yoao` 或 `~/.cache/yoao`。要让测试 API 复用已下载的点云帧，给 API 和 `seed.py` 配置相同的缓存根。视频示例可加 `--video <path>`。

本机无 Docker 直连模式（`pnpm setup`）默认将数据根放在 `~/.local/share/yoao-dev`（与源码目录隔离以满足 `yoao-host.py` 沙箱约束）；Compose 开发模式默认在仓库根目录的 `./data/`。修改 `YOAO_DATA_DIR` 时，密钥、部署队列、训练状态和 DuckDB 的默认路径会随之改变。不要把数据根当作缓存清空。使用 `pnpm dev:worktree` 时，启动器会[为每种模式设置独立目录](../how-to/worktree-environments#首次启动与资源隔离)。

默认演示账号 `admin`/`pm`/`qa`/`anno`/`anno2`/`anno3`/`viewer` 初始密码 `123456`（重跑不重置已有账号或覆盖人工标注）。

## 在线学习与训练执行器联调（可选）

### 1. 准备训练执行器

按[受控训练执行器部署](/ops/deploy/docker-compose#_8-5-受控训练执行器-training-executor)配置与 API 一致的目录、凭据、GPU UUID、固定镜像与基础权重。`TRAINING_API_URL` 指向当前开发 API `/api/v1/internal/training`（Linux 宿主 API 仅监听 `127.0.0.1:8000` 时可在独立训练 Compose 用 `network_mode: host`）；执行器非 root 运行，确保 UID/GID 可读 `0600` 凭据并写 `/state`。

### 2. 准备 COCO8 检测夹具

同时准备检测与实例分割初始版本（8 已审核图、30 检测框、30 实例 RLE，官方 4/4 划分；需要 PG/RustFS(S3)/Redis，不自动建实验或启策略）：

```bash
(cd apps/api && PYTHONPATH=. uv run python scripts/seed.py --profile online-training)
```

素材缓存默认在 `<YOAO_CACHE_DIR>/seed-assets/`。`--cache-dir` 直接指定素材缓存目录，`--offline` 禁止下载。若使用 `--asset-dir`，目录中须同时包含 `coco8/` 和 `coco8-seg/`。完整验收见[实例分割在线学习验收](../how-to/validate-segmentation-online-learning)。

## 常用开发与迁移命令

```bash
# 测试
pnpm test                                              # Web Vitest
pnpm dev:worktree -- exec --mode e2e -- pnpm test:e2e  # Playwright E2E
(cd apps/api && uv run pytest)
(cd apps/training-executor && uv run pytest)

# OpenAPI 与代码质量
pnpm openapi:export && pnpm openapi:check && pnpm codegen
pnpm format:check && pnpm lint && pnpm typecheck

# Alembic 迁移（规范见 ../how-to/add-migration）
(cd apps/api && uv run alembic upgrade head)
(cd apps/api && uv run alembic revision --autogenerate -m "...")
(cd apps/api && uv run alembic downgrade -1)

# 文档站（YOAO-Docs 根目录）
pnpm dev && pnpm build
```
