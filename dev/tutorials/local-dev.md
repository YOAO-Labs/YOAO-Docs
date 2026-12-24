---
title: 本地开发环境搭建
audience: [dev]
type: tutorial
status: stable
last_reviewed: 2026-12-24
---

# 本地开发

API 与 Web 在宿主机热重载，PostgreSQL、Redis、MinIO、Mailpit、Celery worker 与 Beat 运行在 Compose；在线学习另配独立 `training-executor`。

## 前置依赖

Node.js `>= 22`（`.nvmrc` / `engine-strict`）、pnpm `>= 10`、Python `>= 3.11` + [uv](https://docs.astral.sh/uv/)、Docker + Compose；推荐安装 [pre-commit](https://pre-commit.com/)。

## 一次性初始化（Setup）

同步 API 测试依赖并启动本地基础设施。

```bash
pnpm install

(cd apps/api && uv sync --locked --extra test)

docker compose up -d --wait postgres redis minio mailpit
```

首次冷启动须按[本地冷启动](/ops/deploy/development#development-cold-start)完成迁移与普通角色 / Jobs / 视频 / 图片受限凭据授权，切勿在未配受限凭据前直接起完整栈。

<span id="orca-工作树初始化" aria-hidden="true"></span>

## Orca 多工作树初始化（Worktree）

Orca 初始化脚本会复用源 checkout 已校验的插件制品，或从固定的官方发布下载。各工作树分别创建 API 和 SDK 虚拟环境，并生成自己的 API 类型。手动执行初始化时使用以下命令。

```bash
orca worktree create --name my-task --agent codex --setup skip --json
cd /path/to/new-worktree
ORCA_ROOT_PATH="/path/to/source-checkout" ORCA_WORKTREE_PATH="$PWD" bash scripts/orca-worktree-setup.sh
python3 scripts/tests/test-orca-worktree-setup.py
```

随后运行 `pnpm dev:worktree`（需后台任务加 `-- up --with-worker`）即可自动隔离库、Redis、十个 bucket 与端口，详见[独立工作树开发环境](../how-to/worktree-environments)。

## 日常启动流

仅用于已完成迁移与窄授权的当前开发库（`HOST_JOBS_PUBLICATION_FILE` 指向宿主 API 受限 DSN 文件，无需 claim 凭据）：

```bash
docker compose up -d --wait
JOBS_PUBLICATION_DATABASE_URL_FILE="$HOST_JOBS_PUBLICATION_FILE" pnpm dev:api   # 终端 1
pnpm dev:web                                                                    # 终端 2 → http://localhost:3000
docker compose ps celery-worker celery-worker-gpu celery-worker-cpu celery-worker-export \
  celery-worker-image-pyramid celery-worker-gpu-control celery-worker-maintenance \
  celery-worker-jobs-recovery celery-beat
```

- Celery 不热重载代码，改 `apps/api/app/workers/` 后须 `docker compose restart <worker>`。可选模块与进程矩阵见[部署矩阵](/ops/deploy/docker-compose#module-process-selection)。
- 实时 Swagger：`http://localhost:8000/docs`；静态 API 参考：[/api/](/api/)。

## 准备演示数据（可选） {#demo-data}

仅限开发或 staging（脚本拒绝 production）：

```bash
(cd apps/api && uv run python scripts/seed.py)
```

首次运行会下载约 4 GB 的 nuScenes mini 到 `<YOAO_CACHE_DIR>/nuscenes-mini/`。缓存根未配置时，使用 `$XDG_CACHE_HOME/yoao` 或 `~/.cache/yoao`。要让测试 API 复用已下载的点云帧，给 API 和 `seed.py` 配置相同的缓存根。视频示例可加 `--video <path>`。

源码开发的持久数据默认在仓库根目录的 `./data/`。修改 `YOAO_DATA_DIR` 时，密钥、部署队列、训练状态和 DuckDB 的默认路径会随之改变。不要把数据根当作缓存清空。使用 `pnpm dev:worktree` 时，启动器会[为每种模式设置独立目录](../how-to/worktree-environments#首次启动与资源隔离)。

默认演示账号 `admin`/`pm`/`qa`/`anno`/`anno2`/`anno3`/`viewer` 初始密码 `123456`（重跑不重置已有账号或覆盖人工标注）。

## 在线学习与训练执行器联调（可选）

### 1. 准备训练执行器

按[受控训练执行器部署](/ops/deploy/docker-compose#_8-5-受控训练执行器-training-executor)配置与 API 一致的目录、凭据、GPU UUID、固定镜像与基础权重。`TRAINING_API_URL` 指向当前开发 API `/api/v1/internal/training`（Linux 宿主 API 仅监听 `127.0.0.1:8000` 时可在独立训练 Compose 用 `network_mode: host`）；执行器非 root 运行，确保 UID/GID 可读 `0600` 凭据并写 `/state`。

### 2. 准备 COCO8 检测夹具

同时准备检测与实例分割初始版本（8 已审核图、30 检测框、30 实例 RLE，官方 4/4 划分；需要 PG/MinIO/Redis，不自动建实验或启策略）：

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
