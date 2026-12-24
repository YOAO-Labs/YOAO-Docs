---
title: 独立工作树开发环境
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-24
---

# 独立工作树开发环境

`pnpm dev:worktree` 为当前 checkout 隔离数据库、Redis、十个 MinIO bucket、端口与临时目录，避免不同分支争抢 Alembic 版本或共享状态（非生产权限沙箱，拒绝 staging/production 配置，不启停共享 PostgreSQL/MinIO）。

## 前置条件

- macOS/Linux、Node.js、pnpm 与当前 checkout 独立的 `apps/api/.venv`（先完成[Orca 工作树初始化](../tutorials/local-dev#orca-工作树初始化)）。
- 本机 Docker 可用，主目录已启动共享基础设施：`docker compose up -d postgres minio`。
- PostgreSQL 为无 query 参数的本机 `postgresql+asyncpg` URL，运行与迁移连接指向同一实例；迁移账号须具备 `CREATEDB` 与 `CREATEROLE`（用于生成两套 Jobs 函数账号；基础配置共用 owner 时还会自动生成受限普通运行账号）。MinIO 须为本机且具备建桶与打标权限。
- 默认关闭外发 SMTP、Sentry、共享 ML 后端自动注册与 GPU 控制；`--with-worker` 不消费 `gpu` 队列，Beat 仅调度 `jobs.recovery`。
- `init/up/exec/reset` 会在 API 导入前自动初始化缺失的 TrackEval 子模块（`doctor`/`stop`/`destroy` 不发网络请求）；构建模型镜像前另跑 `git submodule update --init --recursive`。

## 首次启动与资源隔离

```bash
pnpm dev:worktree
# 需要导入/导出/审计/派生媒体等后台任务时：
pnpm dev:worktree -- up --with-worker
```

| 资源            | 隔离方式                                                                            |
| --------------- | ----------------------------------------------------------------------------------- |
| PostgreSQL      | 共享实例独立库 `yoao_wt_<id>_<mode>`（库 comment 记归属）                           |
| Redis           | 独立带归属标签容器（仅绑本机，AOF 存于工作树目录）                                  |
| MinIO           | 共享实例十个带归属标签 bucket（`MINIO_INPUTS_BUCKET` 独立启用 versioning；`test`/`e2e` 另为 `MINIO_IMPORT_BUCKET` 启用 versioning；均不推广到 `media-cache`） |
| API / Web       | 自动分配空闲端口（端口锁在 `~/.cache/aap-dev-ports`），媒体统一走同源 Vite `/minio` |
| Celery          | `--with-worker` 启普通（`default,media,cleanup,audit,export,image-pyramid,ml.cpu`）、维护（`maintenance`）与 Jobs 恢复（`jobs.recovery`）worker；代码修改后须重启 |
| 运行数据与缓存 | 在当前工作树的模式目录下，`YOAO_DATA_DIR` 指向 `data/yoao/`，`YOAO_CACHE_DIR` 指向 `cache/yoao/`，临时目录为 `tmp/`。 |
| DuckDB 与队列 | 分析库在 `data/yoao/analytics/analytics.duckdb`。部署与维护队列从当前数据根的 `control/` 派生，不继承主检出的自定义队列和插件目录缓存。 |

- **身份与凭据**：`.worktree/identity.json` 保存稳定 ID；受限运行账号 `yoao_wt_<id>_<mode>_app` 及两个 Jobs 账号凭据存于 `0600` 文件（`runtime-credentials.json`、`jobs-{dispatch,publication}-credentials.json`）。**切勿复制、软链或删除 `.worktree/`**；损坏或归属不匹配时拒绝自动接管（旧 `aap` 命名环境须用匹配旧工具退役）。
- **最小权限注入**：前端仅获公开配置；API/普通 worker 经匿名管道拿受限运行连接并清空迁移/Identity/Inference 专用连接变量。进程身份同时校验 Linux `boot_id`、`/proc/<pid>/stat` `start_ticks`、工作树范围与命令摘要（不以 `ps lstart` 判身份）。
- **主检出存储保护隔离**：主开发环境的受管存储配置代次、部署清单与维护回执固定存放在仓库外的 `~/.local/state/ai-annotation-platform/development-runtime/storage-guard/`，不写入仓库根 `.env` 或 `.env.local`。`scripts/orca-worktree-setup.sh` 仅共享基础 `.env` / `.env.local`，`pnpm dev:worktree` 仅向工作树子进程注入独立库、桶、Redis 与端口；工作树的初始化、运行与销毁不会继承或改写主环境的存储配置代次、systemd drop-in 与服务，也禁止在工作树中调用主检出 `ai-annotation-platform-dev-restart` 操作主环境（见[主开发环境存储配置保护](/ops/deploy/development#development-restart)）。
- **初始管理员**：新库无业务账号，在 `exec --mode dev` 下运行 `scripts.bootstrap_admin`（凭据配置见[开发部署说明](/ops/deploy/development#_2-5-首个-super-admin)）。

## 三种模式与常用命令

- `dev`（默认）：日常开发（`dev` 模式下 pytest 与 Playwright 会拒绝运行以防清库）。
- `test`（`exec` 默认）：可丢弃 API 测试环境。
- `e2e`：独立端到端测试环境。

同模式同时仅允许一个会话；不同模式或不同工作树可并行：

```bash
pnpm dev:worktree -- init --mode test
pnpm dev:worktree -- exec --mode test -- sh -c 'cd apps/api && .venv/bin/python -m pytest tests/test_alembic_drift.py'
pnpm dev:worktree -- exec --mode e2e -- pnpm test:e2e
pnpm dev:worktree -- exec --mode e2e --with-worker -- pnpm test:e2e
```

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

## 手动验收筛选功能

```bash
pnpm dev:worktree -- up --mode e2e --scenario filtering
```

在空 `e2e` 库生成 `seed.filtering()` 夹具并启动 API/Web（默认账号 `admin-manualfilter@e2e.test` / `anno-manualfilter@e2e.test` / `rev-manualfilter@e2e.test`，密码 `Test1234`）。覆盖 8 个场景：图片任务权限（6 vs 5 题）、同对象属性（`car AND blue` 仅命中 `SAME`）、必填属性与保存视图、101 条对象分页、101+1 条 Scene 轨迹、视频 AI 待审（`V-1/V-2/V-3`）、视频显示/批量范围（`V-3` `F0/F10`）与管理列表 URL 恢复。

`Ctrl+C` 或 `stop` 保留数据（记录于 `.worktree/e2e/data/filtering.json`，期间同模式 `exec` 会被拒绝防全局清理覆盖）；结束后按下面流程 `reset` 或 `destroy`。

## 诊断、停止、重建与退役

```bash
pnpm dev:worktree -- doctor [--mode test|e2e]
pnpm dev:worktree -- stop --mode <mode>
pnpm dev:worktree -- reset --mode <mode> --confirm '<id>:<mode>'
pnpm dev:worktree -- destroy --mode <mode> --confirm '<id>:<mode>'
```

- `doctor` 只读输出 JSON（含 `resources.confirmation`；停止后 `healthy=false` 属正常）。
- `stop` 停进程与 Redis 容器，保留库、账号、bucket 与 AOF；`reset` 删除并重建迁移；`destroy` 删除模式资源（保留工作树身份）。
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
apps/api/.venv/bin/python -m unittest discover -s scripts -p 'test_worktree*.py' -v
apps/api/.venv/bin/python scripts/tests/test-orca-worktree-setup.py
# 以下两项会创建并销毁真实临时资源（仅在核对过的本机基础设施运行）：
apps/api/.venv/bin/python scripts/verify_worktree_isolation.py -v
apps/api/.venv/bin/python scripts/verify_worktree_maintenance.py
```
