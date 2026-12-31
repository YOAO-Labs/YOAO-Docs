---
title: 测试指南
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 测试指南

选择能捕获本次回归的最窄入口：纯规则用单测，事务/权限/存储用隔离集成测试，跨页持久化/画布/设备用浏览器或专项验收。

<span id="测试金字塔" aria-hidden="true"></span>
<span id="分层归属与运行入口" aria-hidden="true"></span>
<span id="g0-测试归属与入口清单" aria-hidden="true"></span>

## 1. 选测试

| 要证明的行为                       | 首选入口                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Python 纯规则、便携契约或 owner 包 | 所属 Python 项目 `uv run pytest <文件或 nodeid>`（仅无服务依赖用例可脱离隔离环境）                                              |
| API 事务、锁、权限、任务或真实存储 | `dev:worktree exec --mode test` 定向 API pytest。Compose 配置和迁移见[模块专项](./how-to/run-specialized-tests#模块边界定向验收)                                               |
| Web 组件与客户端请求               | `pnpm --filter web test <文件或目录>`（MSW 不替代后端权限/持久化验证）                                                          |
| 桌面端与原生 Rust 层               | `pnpm --dir apps/desktop test`（Vitest）与 `cargo test --manifest-path native/Cargo.toml`（`yoao-os` / `yoao-host`）            |
| 浏览器业务、真实媒体或渲染         | `dev:worktree exec --mode e2e` 运行目标 Playwright spec；Mask/点云/视频/源码 Worker 走专项入口                                  |
| ML 协议、SDK 工件或训练与存储      | [ML CPU runner](/plugins/protocols/inference-v2#协议验证) 或[模块与领域专项](./how-to/run-specialized-tests)                     |

- [测试归属清单](https://github.com/YOAO-Labs/YOAO/blob/dev/scripts/ci/test-suites.json)维护 Python 测试根与 CI 套件：`node scripts/ci/test-suite-inventory.mjs` 查未登记测试根，`bash scripts/ci/run-ml-cpu-tests.sh list` 列 ML CPU 套件。
- **分层 CI 与周度全量（[ADR-0216](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0216-tiered-ci-weekly-full-and-rc-verification.md)）**：目标为 `dev` 或 `ci/**` 的 PR、`dev` 推送及手动 `tier=pr` 均由 `CI / Plan`（`scripts/ci/plan-ci.mjs`）按变更域选测（纯文档改动仅跑 `CI / Docs` 与文档子集 `CI / Lint`；未知路径或改动 CI 规则回退至全部 PR 级作业）；`CI / Verdict`（`scripts/ci/verify-ci-verdict.py` 与 `audit-e2e-requirements.mjs`）严格 fail-closed 核验回执与零用例/全跳过。每周日 UTC 20:17（北京时间周一 04:17）及手动 `tier=full` 执行全量（后端 4 片 + 32 套 E2E），失败由 `CI / Report`（`scripts/ci/nightly-report.py`）自动维护 `ci-nightly` issue；两周耗时与漏检度量见 `scripts/ci/ci-metrics.py`。详见[主仓库 PR 检查](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/ci/pr-checks.md)。

## 2. 隔离并运行

先按[独立工作树前置条件](./how-to/worktree-environments#前置条件)准备共享 PG/RustFS（S3）与本 checkout 环境；需要真实 worker 时加 `--with-worker`。

### 后端：pytest (`apps/api`)

<span id="常用命令" aria-hidden="true"></span>
<span id="ci-分片运行" aria-hidden="true"></span>

```bash
pnpm dev:worktree -- exec --mode test -- \
  bash -lc 'cd apps/api && .venv/bin/python -m pytest -q tests/test_cursor_codec.py'
```

- 复验 CI 分片沿用对应 Job 的 `--shard-tier`（PR 层 3 片子集跳过 `pr.full_only`，改动测试经 `--include-tests` 回拉；全量 4 片）与 `--shard-index` / `--shard-count`（分片计划由 `apps/api/tests/plan_shards.py` 生成）；需真实提交或并发锁时用独立连接，不以 SAVEPOINT 冒充 commit。
- 数据库授权与角色边界测试需要 Docker 和本机 `psql`。pytest 为这些用例单独启动 PostgreSQL，校验本次实例的身份后再迁移、配置权限，结束时销毁实例。`TEST_DATABASE_URL` 和 `MIGRATION_DATABASE_URL` 不能指定授权目标。清理恢复测试另启一次性 S3（RustFS）容器，不读写工作树的存储桶。
- 命名与清理约定：`apps/api/tests/test_*.py` 及测试函数按领域与行为命名（`test_<domain>_<capability>.py`），不使用 `slice*`、`w*`、`ism*`、`p2a_`、`r9_`、`d0d_`、`review_fixes`、`_polish`、`_expanded` 等开发批次代号，同时保留真实业务术语（如 `test_annotation_slices.py`、S3、KITTI P2）。删除冗余或脆弱用例前须先证明同风险替代用例通过。
- API 分片直接安装 `apps/api/uv.lock`。SDK 分发测试从仓库指定的官方发布获取并校验 `yoao-plugin-sdk` 制品。
- 在 `apps/api` 运行 `uv run --locked python -m scripts.qualify_nuscenes_export` 可复验 NuScenes 导出。该命令生成真实导出包，再使用独立锁定的官方 devkit 读取样本链和点云。

### 前端：Vitest + MSW (`apps/web`)

<span id="常用命令-1" aria-hidden="true"></span>
<span id="msw-接口模拟" aria-hidden="true"></span>
<span id="组件测试边界" aria-hidden="true"></span>

运行 `pnpm --filter web test <文件或目录>`。用精确 `server.use(...)` 匹配真实方法与路径，断言用户可观察状态或 HTTP 行为，不测私有 state 或样式类。

### 前端：Playwright E2E

```bash
pnpm dev:worktree -- exec --mode e2e -- \
  pnpm --filter web test:e2e e2e/tests/auth.spec.ts
```

按 [E2E README](https://github.com/YOAO-Labs/YOAO/blob/dev/apps/web/e2e/README.md) 选 spec 与专项启动器。`test:e2e:mask-native` 与 `test:e2e:mask-native-editor` 自行管理隔离环境，直接从仓库根运行 `pnpm --filter web <脚本>`，勿套在 `dev:worktree exec` 内。

<span id="核心-fixture" aria-hidden="true"></span>
<span id="编写-api-测试示例" aria-hidden="true"></span>
<span id="test-seed-路由与-e2e-fixture" aria-hidden="true"></span>

### 夹具与清理

API fixture 见 `apps/api/tests/conftest.py`；受控 E2E 夹具按运行登记资源与对象版本清理，忙锁或未知归属保留责任不扫桶强删。

<span id="module-boundary-acceptance" aria-hidden="true"></span>

### 模块边界与领域专项验收

- [模块边界定向验收](./how-to/run-specialized-tests#模块边界定向验收)
- <span id="python-sdk-仓内契约和发行物" aria-hidden="true"></span>[Python SDK 仓内与发行物](./how-to/run-specialized-tests#python-sdk-仓内契约和发行物)
- <span id="在线学习与训练执行器测试" aria-hidden="true"></span>[在线学习与训练执行器](./how-to/run-specialized-tests#在线学习与训练执行器测试)
- <span id="本地执行器交接与负载观测" aria-hidden="true"></span>[本地执行器交接](./how-to/run-specialized-tests#本地执行器交接与负载观测)
- <span id="数据集、存储迁移与只读站点-agent-测试" aria-hidden="true"></span>[存储与站点 Agent](./how-to/run-specialized-tests#数据集、存储迁移与只读站点-agent-测试)
- <span id="超大图金字塔与瓦片调度测试" aria-hidden="true"></span>[超大图金字塔与瓦片](./how-to/run-specialized-tests#超大图金字塔与瓦片调度测试)
- <span id="统一-webgpu-视觉基线与性能基准" aria-hidden="true"></span>[统一 WebGPU 视觉基线与跨媒体基准](./how-to/video-workbench-performance-regression#3-统一-webgpu-视觉基线与跨媒体基准)：`pnpm --dir apps/web gpu:visual-oracle` 校验 6 组确定性黄金帧（支持 `--write-golden` 与 `--fault-inject <hole|dash|mask-bit|clip-3d>`），配合 `gpu:unified-bench` 与 `--workbench` 实机工作台采样区分合成基准与真实渲染证据；排障见[统一 WebGPU 渲染与回退排查](./troubleshooting/webgpu-unified-rendering)

## 3. 门禁与结果判读

<span id="ci-测试分层与套件路由" aria-hidden="true"></span>
<span id="布局与画布分片策略" aria-hidden="true"></span>
<span id="套件路由与必需审计" aria-hidden="true"></span>
<span id="重试策略与画布落库断言" aria-hidden="true"></span>
<span id="覆盖率门禁" aria-hidden="true"></span>

- **结果判读**：对照实际 collection、逐用例报告与退出码，分别记录未收集/跳过/失败/资源未清理；核心失败后重试转绿不代表核心通过；PR 浏览器选集按 `scripts/ci/audit-e2e-requirements.mjs` 核对 `e2e-selection-report`。
- **静态门禁**：`pnpm lint` 检查重复参数/标题、空 `expect`、E2E 导入 `/src/` 及不严谨的写入等待；`pnpm --filter web lint:pagination`（`apps/web/scripts/check-no-legacy-pagination.mjs`）阻断重新引入传统页码分页组件/Hook 及 Lucide 漏斗图标；`pnpm lint:comments` 检查源码注释门禁（`--base <提交>` 查分支，`--test` 自测）；`python3 scripts/checks/check_api_test_hygiene.py`（已接入 pre-commit `api-test-hygiene` 与 CI `Lint`）阻断开发批次测试命名及分片/忽略/文档影响映射中的失效测试路径，并对疑似孤立辅助模块、fixture 与 `.prettierignore` 过期 API 快照规则输出非阻断提示。
- **OpenAPI 契约**：公开路由或 Schema 变更后跑 `pnpm openapi:export` → `pnpm openapi:check` → `pnpm codegen`（`packages/python-sdk/tests/test_openapi_contract.py` 校验零漂移，`apps/api/tests/test_project_pagination.py` 覆盖项目列表的游标推进、末页和非法游标，见[OpenAPI Codegen](./concepts/api-schema-boundary#openapi-codegen)）。
- **Pre-commit**：随 `pnpm install`（`scripts/ops/install-git-hooks.sh`）自动安装，也可手工运行 `pre-commit install && pre-commit install --hook-type pre-push`；失败时修复根因勿跳过。
