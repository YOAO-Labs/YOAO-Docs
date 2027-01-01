---
title: 独立工作树开发环境
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 独立工作树开发环境

`pnpm dev:worktree` 为当前 checkout 隔离数据库、Redis、十个对象存储（RustFS / S3）bucket、端口与临时目录，避免不同分支争抢 Alembic 版本或共享状态（非生产权限沙箱，拒绝 staging/production 配置，不启停共享 PostgreSQL/RustFS）。

## 前置条件

- macOS/Linux、Node.js、pnpm 与当前 checkout 独立的 `apps/api/.venv`（先完成[Orca 工作树初始化](../tutorials/local-dev#orca-工作树初始化)）。
- 共享 PostgreSQL 与 S3（默认 RustFS 1.1.0，兼容 MinIO）可由本机无 Docker 直连栈（`pnpm setup`）或 Docker Compose（`docker compose up -d postgres rustfs`）提供。`dev`/`test` 检测到宿主机 `redis-server` 时默认免 Docker 运行；`e2e`、Raster、`--redis-backend docker` 或 `--with-fixture-store` 仍需本机 Docker 可用。
- PostgreSQL 为无 query 参数的本机 `postgresql+asyncpg` URL，运行与迁移连接指向同一实例；迁移账号须具备 `CREATEDB` 与 `CREATEROLE`（用于创建 `jobs-dispatch`、`jobs-publication`、`assets-video`、`assets-image` 四个 worker 账号；应用与迁移登录同名时还会自动创建受限普通运行账号）。S3（RustFS/MinIO）须为本机且具备建桶与打标权限。
- 默认关闭外发 SMTP、Sentry、共享 ML 后端自动注册与 GPU 控制；`--with-worker` 不消费 `gpu` 队列，Beat 默认仅调度 `jobs.recovery`。
- `init/up/exec/reset` 会在 API 导入前自动初始化缺失的 TrackEval 子模块（`doctor`/`status`/`logs`/`stop`/`destroy` 不发网络请求）；构建模型镜像前另跑 `git submodule update --init --recursive`。

## 首次启动与资源隔离

```bash
pnpm dev:worktree
# 需要导入/导出/审计/派生媒体等后台任务时：
pnpm dev:worktree -- up --with-worker
# Agent / 后台启动并输出结构化 JSON（直接管道解析 stdout 时用 pnpm -s 或 node scripts/dev-worktree.mjs）：
pnpm -s dev:worktree -- up --with-worker --detach --json
```

| 资源           | 隔离方式                                                                                                                                                                                                                                                                                                                          |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL     | 共享实例独立库 `yoao_wt_<id>_<mode>`（库 comment 记归属）                                                                                                                                                                                                                                                                         |
| Redis          | 默认 `--redis-backend auto`（或 `YOAO_WORKTREE_REDIS_BACKEND`）：`dev`/`test` 优先宿主机 `redis-server` 子进程（记于 `0600` `.worktree/<mode>/redis-process.json`）；`e2e` 与回退使用带归属标签的 Docker `redis:7-alpine` 容器；均仅绑 `127.0.0.1`，AOF 存于 `.worktree/<mode>/redis/`                                            |
| 对象存储（S3） | 共享实例十个带归属标签 bucket（`S3_INPUTS_BUCKET` 独立启用 versioning；`test`/`e2e` 另为 `S3_IMPORT_BUCKET` 启用 versioning；均不推广到 `media-cache`）。`test` 的隔离 Docker S3 `fixture-store` 改为按需创建（`--with-fixture-store` / `YOAO_WORKTREE_FIXTURE_STORE=1` 或已存在 `fixture-store-owner.json`），`e2e` 默认自动准备 |
| API / Web      | 自动分配空闲端口（端口锁在 `~/.cache/yoao-dev-ports`），API 与 Web 并行启动及就绪探测，媒体统一走同源 Vite `/minio`                                                                                                                                                                                                               |
| Celery         | `--with-worker` 并行启动普通（`default,media,cleanup,audit,export,image-pyramid,ml.cpu`）、维护（`maintenance`）与 Jobs 恢复（`jobs.recovery`）worker，以及精简 `jobs_recovery_beat`。加 `--with-inference` 时也调度模型健康检查。修改 worker 代码后须重启。                                                                      |
| 运行数据与日志 | 在当前工作树的模式目录下，`YOAO_DATA_DIR` 指向 `data/yoao/`，`YOAO_CACHE_DIR` 指向 `cache/yoao/`，`POINT_CLOUD_LOD_DIR` 指向 `data/yoao/point-cloud-lod`，临时目录为 `tmp/`，`--detach` 与后台子进程日志写入 `0600` 私有目录 `logs/*.log`                                                                                         |
| DuckDB 与队列  | 分析库在 `data/yoao/analytics/analytics.duckdb`。部署与维护队列从当前数据根的 `control/` 派生，不继承主检出的自定义队列和插件目录缓存。                                                                                                                                                                                           |

- **身份与凭据**：`.worktree/identity.json` 保存稳定 ID；受限运行账号 `yoao_wt_<id>_<mode>_app` 及四个 worker 账号凭据存于 `0600` 文件（`runtime-credentials.json`、`jobs-{dispatch,publication}-credentials.json`、`assets-{video,image}-credentials.json`），原生 Redis 进程身份存于 `redis-process.json`，`destroy` 会一并清理。**切勿复制、软链或删除 `.worktree/`**；损坏或归属不匹配时拒绝自动接管（旧 `aap` 命名环境须用匹配旧工具退役）。
- **最小权限注入**：前端仅获公开配置；API/普通 worker 经匿名管道拿受限运行连接并清空迁移/Identity/Inference/外部服务等专用选择器（并剥离继承的 `SMTP_PORT`）。进程身份同时校验 Linux `boot_id`、`/proc/<pid>/stat` `start_ticks`、工作树范围与命令摘要（不以 `ps lstart` 判身份）。
- **主检出存储保护隔离**：主开发环境的受管存储配置代次、部署清单与维护回执固定存放在仓库外的 `~/.local/state/ai-annotation-platform/development-runtime/storage-guard/`（dev-restart 守卫同时兼容 `yoao-development` Compose 项目与 `rustfs` 服务），不写入仓库根 `.env` 或 `.env.local`。`scripts/orca-worktree-setup.sh` 仅共享基础 `.env` / `.env.local`，`pnpm dev:worktree` 仅向工作树子进程注入独立库、桶、Redis 与端口；工作树的初始化、运行与销毁不会继承或改写主环境的存储配置代次、systemd drop-in 与服务，也禁止在工作树中调用主检出 `yoao-development-restart` / `ai-annotation-platform-dev-restart` 操作主环境（见[主开发环境存储配置保护](/ops/deploy/development#development-restart)）。
- **默认开发账号**：`dev` 模式首次 `up` 自动 seed 内置开发测试账号（`admin`、`pm`、`qa`、`anno`、`anno2`、`anno3`、`viewer`，初始密码 `123456`）；重复 `up` 会先检查账号是否已存在并跳过重复 seed。如需另建自定义超级管理员，可在 `exec --mode dev` 下运行 `scripts.bootstrap_admin`（凭据配置见[开发部署说明](/ops/deploy/development#_2-5-首个-super-admin)）。

## 三种模式与常用命令

- `dev`（默认）：日常开发（`dev` 模式下 pytest 与 Playwright 会拒绝运行以防清库）。
- `test`（`exec` 默认）：可丢弃 API 测试环境。
- `e2e`：独立端到端测试环境。

同模式同时仅允许一个会话；不同模式或不同工作树可并行：

```bash
pnpm dev:worktree -- init --mode test
pnpm dev:worktree -- exec --mode test -- sh -c 'cd apps/api && .venv/bin/python -m pytest tests/test_assembly_compose_overlays.py'
pnpm dev:worktree -- exec --mode test --with-fixture-store -- sh -c 'cd apps/api && .venv/bin/python -m pytest tests/...'
pnpm dev:worktree -- exec --mode e2e -- pnpm test:e2e
pnpm dev:worktree -- exec --mode e2e --with-worker -- pnpm test:e2e
```

常用参数：

- `--redis-backend auto|native|docker`：显式指定 Redis 后端（默认 `auto`）。
- `--with-fixture-store`：在 `test` 模式显式拉起隔离 `fixture-store` Docker S3 容器（适用于 `up`/`init`/`exec`/`reset`）。
- `-d` / `--detach` 与 `--ready-timeout <秒>`：仅用于 `up`，后台启动并等待 HTTP 与请求的 worker 就绪（默认超时 `90` 秒）。

### E2E 运行时与 Inference 恢复约束

- `exec --mode e2e` 撤销本库 `PUBLIC` 临时表权限，并启动独立函数账号的真实 Routing / 健康观测 HTTP owner（凭据在 `.worktree/e2e/inference-credentials.json`，30s 总就绪期限）；API/worker 仅获 HTTP 选择器。
- 规范 E2E 在 Linux subreaper 边界下运行，中断时协作通知而不强杀，无法证明后代排空时保留 `run.json` 阻断 `stop`/`destroy`。
- Linux 内核未启用 `CONFIG_CHECKPOINT_RESTORE` 时，工作树监督进程和 Mask 消费者会从同一 PID 命名空间的 `/proc/<pid>/stat` 读取父进程号。仍需完整的 procfs 进程视图、pidfd 和退出回执。权限错误不能视为子进程已退出。
- Rootless Docker 的网关可能只在 Docker 自己的网络命名空间内可用。若绑定网关报 `EADDRNOTAVAIL`，在实际运行 Playwright 的网络命名空间检查 `ip addr` 和 `ip route`。确认测试进程能绑定测试网关、访问专用对象存储，且 Inference 能回连测试提供方公布的非回环地址（默认来自主机名解析，可用 `PLAYWRIGHT_ML_FIXTURE_HOST` 指定）。单独检查宿主机映射端口无法覆盖这两条链路。
- 使用独立网络命名空间时，先准备离线构建依赖。仅转发本次隔离服务的端口，保持网络可用直至监督进程完成清理。若回收失败，保留归属记录，先运行 `doctor --mode e2e` 确认阻塞原因。
- 原监督进程已退出但 Inference owner 仍在服务或排空回执丢失时，用持有模式锁的恢复命令处理：

```bash
pnpm dev:worktree -- recover-inference -- <恢复命令>
pnpm dev:worktree -- recover-inference --finish-drain
```

- 运行级夹具由 `seed-request.py` 独立 owner 进程准备/清理；命名空间冲突返 `409 fixture_scope_busy`，结果不明保留清理责任（`fixture_run_unsettled`）；Audit 清理使用 `(id, created_at)` 复合回执。

## 在现有验收项目中运行推理插件

```bash
pnpm -s dev:worktree -- up --mode e2e --with-worker --with-inference --detach --json
```

`--with-inference` 随本工作树启动独立的推理服务，使用和 E2E 自动化相同的权限隔离。它不创建测试账号、项目或任务。精简 Beat 额外每分钟安排一次模型健康检查，避免已启用的插件因状态过期而从工作台消失。插件仍需单独安装并授予项目使用权。

Web 使用 Vite 热更新，API 在应用源码变化时重载。修改 Inference、共享协议或 worker 后，等活动任务结束，执行 `pnpm dev:worktree -- stop --mode e2e` 并用上面的命令重新启动。停止不会删除验收数据。已经签名安装的插件需按插件更新流程替换，不能靠修改本地源码更新。

## 手动验收筛选功能

```bash
pnpm dev:worktree -- up --mode e2e --scenario filtering
# 后台启动并返回访问地址、账号与 8 个验收场景指南：
pnpm -s dev:worktree -- up --mode e2e --scenario filtering --detach --json
```

在空 `e2e` 库生成 `seed.filtering()` 夹具并启动 API/Web（使用简化账号 `admin` / `anno` / `rev`，初始密码 `123456`）。覆盖 8 个场景：图片任务权限（6 vs 5 题）、同对象属性（`car AND blue` 仅命中 `SAME`）、必填属性与保存视图、101 条对象分页、101+1 条 Scene 轨迹、视频 AI 待审（`V-1/V-2/V-3`）、视频显示/批量范围（`V-3` `F0/F10`）与管理列表 URL 恢复。

`Ctrl+C` 或 `stop` 会暂停推理夹具 owner 并封闭夹具 authority（释放空闲 PG 连接），同时保留 `.worktree/e2e/data/filtering.json` 供下次 `up` 直接复用（期间同模式 `exec --mode e2e` 会被拒绝防全局清理覆盖）。仅清理筛选场景数据可运行 `pnpm dev:worktree -- cleanup-scenario --mode e2e`；执行带精确确认值的 `reset`/`destroy` 也会自动先清理该场景再回收资源。

## 诊断、停止、重建与退役

```bash
pnpm dev:worktree -- status [--mode <mode> | --all] [--json]
pnpm dev:worktree -- logs --mode <mode> [--service <name>] [--lines <n>] [--follow] [--json]
pnpm dev:worktree -- doctor [--mode <mode> | --all] [--json]
pnpm dev:worktree -- cleanup-scenario --mode e2e [--json]
pnpm dev:worktree -- stop --mode <mode> [--json]
pnpm dev:worktree -- reset --mode <mode> --confirm '<id>:<mode>' [--json]
pnpm dev:worktree -- destroy --mode <mode> --confirm '<id>:<mode>' [--json]
```

- `status` 仅做纯本地检查（不连接 PostgreSQL/S3/Docker），适合秒级查询运行态、端口与日志目录；`logs` 自动对输出脱敏（`--service` 默认 `all`，`--lines` 默认 `80`，`--follow` 不能与 `--json` 同用）。
- `doctor` 输出完整基础设施与归属校验结果（含 `resources.confirmation`、`worker_roles`、`scenario`、`fixture_store`、`urls`、`logs` 与 `next_actions`；停止后 `healthy=false` 属正常）。
- 全局 `--json` 统一输出 `yoao-worktree-cli/v1` 信封（包含 `ok`、`urls`、`ports`、`accounts`、`workers`、`logs`，出错时提供脱敏后的 `code`/`detail`/`log_path` 及可执行 `next_actions`）。将 stdout 直接交给 JSON 解析器时请使用 `pnpm -s dev:worktree -- ... --json` 或 `node scripts/dev-worktree.mjs ... --json`，避免 pnpm 输出命令头行。
- `stop` 停运行进程与独立 Redis（原生进程或 Docker 容器），保留库、账号、bucket 与 AOF；`reset` 删除并重建迁移；`destroy` 删除模式资源并保留工作树身份（`e2e` 若含 `filtering` 场景会自动先执行清理）。
- 有活跃连接（排除 PG `autovacuum worker`）、活跃会话、未完成输入桶升级（`inputs-bucket-upgrade.json`）或归属不匹配时拒绝删除；基础设施地址变更前须先用旧配置清理旧环境。删除 Git/Orca 工作树前务必先销毁已用模式。
- 共享测试 bootstrap 已结束但需回收原资源时，用原配置显式退役（只允许检查与删除）：

```bash
pnpm dev:worktree -- doctor --mode test --retire-finished-bootstrap
pnpm dev:worktree -- destroy --mode test --retire-finished-bootstrap --confirm '<id>:test'
```

- **迁移冲突**：启动前校验重复 revision / 多 head / 未知版本；`--skip-migrations` 仅在库已处于当前 head 时有效，严禁手改 `alembic_version`。

## 验证启动器本身

```bash
node --test scripts/tests/dev-worktree.test.mjs
PYTHONPATH=scripts apps/api/.venv/bin/python -m unittest discover -s scripts/tests -p 'test_worktree*.py' -v
apps/api/.venv/bin/python scripts/tests/test-orca-worktree-setup.py
# 以下两项会创建并销毁真实临时资源（仅在核对过的本机基础设施运行）：
apps/api/.venv/bin/python scripts/verify_worktree_isolation.py -v
apps/api/.venv/bin/python scripts/verify_worktree_maintenance.py
```
