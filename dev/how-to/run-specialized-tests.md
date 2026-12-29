---
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 运行模块与领域专项测试

先用[测试指南](../testing)选层级；仅涉及独立制品、受限角色、组件恢复或专用硬件时运行本页专项。需独占资源的场景单独运行并保留结果与清理报告。

## 模块边界定向验收

从应用仓库根目录运行。先按[工作树环境](./worktree-environments#前置条件)准备隔离测试库、Redis、RustFS（S3）和该 checkout 的 `apps/api/.venv`。CI 的 `Pytest` 分片收集 `apps/api/tests`，可按需选择以下文件。

| 验证内容 | 在 `apps/api` 下的测试文件 |
| --- | --- |
| Workspace 的指南素材、负责人转移与锁序 | `tests/test_guide_asset_lifecycle.py`、`tests/test_project_transfer.py` |
| Identity 的账号变更并发与撤权 | `tests/test_identity_command_contention.py` |
| Notifications 的发布协议与 Beat 交接 | `tests/test_notification_publication_runtime.py` |
| 素材回收与审计分区 | `tests/test_asset_cleanup_worker.py`、`tests/test_audit_partition.py` |

例如，下面的命令验证负责人转移，并检查并发操作下负责人锁的顺序。

```bash
pnpm dev:worktree -- exec --mode test -- \
  sh -c 'cd apps/api && .venv/bin/python -m pytest -q tests/test_project_transfer.py'
```

服务端共享内核、Inference 和 Assets Source 仍有独立 Python 项目。对应 CI `Owner` 测试使用各项目的测试依赖。

```bash
uv run --directory packages/server-core --extra test pytest -q
uv run --directory apps/inference --extra test --extra runtime pytest -q
uv run --directory apps/storage-gateway --extra test --extra server pytest -q
```

可选服务的 Compose 凭据、进程和调度配置由 `python3 scripts/tests/test_compose_mail.py` 检查，需要本机 Docker Compose。迁移的空库、历史库前向升级和快照修复由 CI 的 `API schema` 运行。在已初始化的独立工作树复验时使用以下命令。

```bash
pnpm dev:worktree -- exec --mode test -- \
  sh -c 'cd apps/api && .venv/bin/python ../../scripts/validate_migrations.py --json'
```

## Python SDK：仓内契约和发行物

在仓库根目录运行以下命令。脚本会复用已校验的本地 `yoao-plugin-sdk` 制品，首次运行从固定的官方发布获取。

```bash
python3.11 scripts/ci/test-sdk-distributions.py "$(mktemp -d)/sdk-reports"
```

在仓库外临时环境构建并测试 SDK 与五个共享契约包（先装 core 测离线发现与缺 CLI extra 报错，再装完整 wheel 跑测试与三组便携向量；两份 JUnit 须恰好覆盖仓内收集清单，缺项/重复/跳过均失败）。

## 在线学习与训练执行器测试

1. **执行器单测（无 DB）**：
   ```bash
   cd apps/training-executor
   uv run --with pytest --with pytest-asyncio pytest
   ```
2. **控制面 API 测试**：
   ```bash
   pnpm dev:worktree -- exec --mode test -- \
     bash -lc 'cd apps/api && .venv/bin/python -m pytest -k training -v'
   ```
3. **真实链路验收**：按[在线学习联调](../tutorials/local-dev#在线学习与训练执行器联调-可选)与[实例分割在线学习验收](./validate-segmentation-online-learning)完成真实训练、回流与发布。

### 本地执行器交接与负载观测

CI 的 `Training executor` 运行执行器的任务状态与预览恢复测试。控制面另在隔离测试库核对失联执行器权限、心跳与终态更新。

```bash
uv run --directory apps/training-executor --with pytest --with pytest-asyncio \
  pytest -q tests/test_assignment_state.py tests/test_preview_worker_recovery.py
pnpm dev:worktree -- exec --mode test -- \
  sh -c 'cd apps/api && .venv/bin/python -m pytest -q tests/test_training_execution_lease_fence.py'
```

测试部署的真实执行与负载时，按[在线学习联调](../tutorials/local-dev#在线学习与训练执行器联调-可选)运行目标训练并观察执行器。

## 数据集、存储迁移与只读站点 Agent 测试

1. **只读原语与站点 Agent 单测（无 DB/Redis）**：
   ```bash
   PYTHONDONTWRITEBYTECODE=1 \
   PYTHONPATH=apps/storage-agent:packages/site-storage/src \
   apps/api/.venv/bin/python -m pytest --import-mode=importlib \
     packages/site-storage/tests \
     apps/storage-agent/tests -p no:cacheprovider
   ```
2. 在独立测试库验证**站点 Agent 中心 API** 的一次性配对、凭据轮换、撤销和已领取任务的关闭权限。

   ```bash
   pnpm dev:worktree -- exec --mode test -- \
     sh -c 'cd apps/api && .venv/bin/python -m pytest -q tests/test_site_agents.py'
   ```

3. **历史测量记录**（各页的命令对应当时的脚本和隔离环境）：[工作台分页](../reference/dataset-workbench-benchmark) · [目录扫描](../reference/dataset-scan-benchmark) · [目录原图读取](../reference/dataset-read-benchmark) · [本地增量同步](../reference/dataset-sync-benchmark) · [训练准备](../reference/dataset-training-benchmark)。

## 超大图金字塔与瓦片调度测试

窄单测：

```bash
pnpm --filter web exec vitest run \
  src/pages/Workbench/stage/imagePyramid.test.ts \
  src/pages/Workbench/stage/imageTileScheduler.test.ts \
  src/pages/Workbench/stage/useImageTileScheduler.test.tsx \
  src/pages/Workbench/stage/useImageStageFit.test.ts
```

50MP/200MP 浏览器回归用 `P-LARGE-IMG` / `DS-LARGE-IMG` 夹具（见[可复现开发夹具](/dev/concepts/image-pyramid-assets#可复现开发夹具)）：断言 `required` 大图自动加载不发 `original` 请求、平移缩放后 stale commit / retained bytes / live bitmap 平稳且离开任务归零、切不同长宽比大图不渲染已释放旧瓦片且 Minimap 与缩放浮条不遮挡。

## 桌面端与原生 Rust 层测试

个人桌面壳层（`apps/desktop`）与跨平台原生 Rust crate（`native/crates/{yoao-os,yoao-host}`）各自维护独立单测：

```bash
pnpm --dir apps/desktop test
cargo test --manifest-path native/Cargo.toml
```

完整浏览器 E2E、Mask/AI 与点云专项见 [E2E README](https://github.com/YOAO-Labs/YOAO/blob/dev/apps/web/e2e/README.md)。
