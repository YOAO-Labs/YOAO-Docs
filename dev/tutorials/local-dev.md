---
title: 本地开发环境搭建
audience: [dev]
type: tutorial
status: stable
last_reviewed: 2026-10-19
---

# 本地开发

API 与 Web 在宿主机热重载，PostgreSQL、Redis、MinIO、Mailpit、Celery worker 与 Beat 运行在 Compose；在线学习另配独立 `training-executor`。

## 前置依赖

Node.js `>= 22`（`.nvmrc` / `engine-strict`）、pnpm `>= 10`、Python `>= 3.11` + [uv](https://docs.astral.sh/uv/)、Docker + Compose；推荐安装 [pre-commit](https://pre-commit.com/)。

## 一次性初始化（Setup）

拉取固定 [Plugin-SDK runtime 快照](https://github.com/YOAO-Labs/Plugin-SDK/releases/tag/platform-ci-runtime-8daeb0cf02ac) 后同步依赖并启动基础设施：

```bash
pnpm install

SDK_MANIFEST=https://github.com/YOAO-Labs/Plugin-SDK/releases/download/platform-ci-runtime-8daeb0cf02ac/manifest.json
SDK_MANIFEST_SHA256=5af0e5e8c3cb68436446b2f917193a024771ec2daf94de29fc35056da75ef8a5
python3 scripts/fetch-python-artifacts.py --manifest "$SDK_MANIFEST" --sha256 "$SDK_MANIFEST_SHA256" \
  --output .artifacts/python/plugin-sdk --package yoao-backend-runtime
(cd apps/api && uv sync --locked --extra test)

docker compose up -d --wait postgres redis minio mailpit
```

首次冷启动须按[本地冷启动](/ops/deploy/development#development-cold-start)完成迁移与普通角色 / Jobs / 视频 / 图片受限凭据授权，切勿在未配受限凭据前直接起完整栈。

<span id="orca-工作树初始化" aria-hidden="true"></span>

## Orca 多工作树初始化（Worktree）

`.artifacts` 不会从源 checkout 自动复制；新建工作树先跳过自动 setup、暂存 runtime wheel 后再执行 `scripts/orca-worktree-setup.sh`（自动软链 `.env*` 与未变更 `node_modules`，独立创建 `apps/api/.venv` 与 `pnpm codegen`）：

```bash
orca worktree create --name my-task --agent codex --setup skip --json
cd /path/to/new-worktree
python3 scripts/fetch-python-artifacts.py --manifest "$SDK_MANIFEST" --sha256 "$SDK_MANIFEST_SHA256" \
  --output .artifacts/python/plugin-sdk --package yoao-backend-runtime
ORCA_ROOT_PATH="/path/to/source-checkout" ORCA_WORKTREE_PATH="$PWD" bash scripts/orca-worktree-setup.sh
python3 scripts/test-orca-worktree-setup.py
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

首次下载 ~4 GB nuScenes mini 至 `~/.cache/ai-annotation-platform/nuscenes-mini`（视频示例加 `--video <path>`）。默认演示账号 `admin`/`pm`/`qa`/`anno`/`anno2`/`anno3`/`viewer` 初始密码 `123456`（重跑不重置已有账号或覆盖人工标注）。

## 在线学习与训练执行器联调（可选）

### 1. 准备训练执行器

按[受控训练执行器部署](/ops/deploy/docker-compose#_8-5-受控训练执行器-training-executor)配置与 API 一致的目录、凭据、GPU UUID、固定镜像与基础权重。`TRAINING_API_URL` 指向当前开发 API `/api/v1/internal/training`（Linux 宿主 API 仅监听 `127.0.0.1:8000` 时可在独立训练 Compose 用 `network_mode: host`）；执行器非 root 运行，确保 UID/GID 可读 `0600` 凭据并写 `/state`。

### 2. 准备 COCO8 检测夹具

同时准备检测与实例分割初始版本（8 已审核图、30 检测框、30 实例 RLE，官方 4/4 划分；需要 PG/MinIO/Redis，不自动建实验或启策略）：

```bash
(cd apps/api && PYTHONPATH=. uv run python scripts/seed.py --profile online-training)
```

默认缓存归档于 `~/.cache/ai-annotation-platform/seed-assets`（支持 `--cache-dir`、`--offline`、`--asset-dir` 需同时含 `coco8/` 与 `coco8-seg/`）。完整验收见[实例分割在线学习验收](../how-to/validate-segmentation-online-learning)。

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
