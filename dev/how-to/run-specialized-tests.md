---
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-11-23
---

# 运行模块与领域专项测试

先用[测试指南](../testing)选层级；仅涉及独立制品、受限角色、组件恢复或专用硬件时运行本页专项。需独占资源的场景单独运行并保留结果与清理报告。

## 模块边界定向验收

从仓库根目录运行 `scripts/verify_module_data_boundary.py`（自动起独立 PG/Redis/对象存储；冷工件场景另需 Docker/Compose）：

```bash
PYTHONPATH="$PWD" apps/api/.venv/bin/python scripts/verify_module_data_boundary.py \
  --output .worktree/workspace-host-acceptance.json \
  --test-file tests/test_workspace_module_assembly_live.py
```

- **Workspace**：默认 `strict` 授权档（指南上传在写对象前拒绝）；另测 `--workspace-consumer-profile default`（LAN 角色）与 `tests/test_guide_clone_api_login_native.py`。包与契约单测：`(cd apps/workspace && uv run --extra test --extra runtime pytest -q)`、`(cd apps/_shared/workspace_contract && uv run --extra test pytest -q)`。成员/负责人转移用例需私有解释器 `AAP_WORKSPACE_RUNTIME_PYTHON`（`uv sync --project apps/workspace --frozen --no-dev --extra runtime --no-editable`）。
- **冷 worker / CLI 镜像**：用当前源码构 `infra/docker/Dockerfile.api`（带 `org.aap.acceptance=workspace-module-api`、`org.aap.acceptance-id`、`org.aap.source-revision` 标签），设 `AAP_WORKSPACE_MODULE_API_IMAGE` 与 `AAP_WORKSPACE_MODULE_API_IDENTITY` 后按表选测：

| 开关（值为 `1`）                          | `--test-file`                                       |
| ----------------------------------------- | --------------------------------------------------- |
| `AAP_WORKSPACE_WORKER_ASSEMBLY_LIVE`      | `tests/test_workspace_worker_assembly_live.py`      |
| `AAP_WORKSPACE_CROSS_FRAME_WORKER_LIVE`   | `tests/test_workspace_cross_frame_worker_live.py`   |
| `AAP_WORKSPACE_EXPORT_WORKER_LIVE`        | `tests/test_workspace_export_worker_live.py`        |
| `AAP_WORKSPACE_VIDEO_TRACKER_WORKER_LIVE` | `tests/test_workspace_video_tracker_worker_live.py` |
| `AAP_WORKSPACE_IMPORT_CLI_LIVE`           | `tests/test_workspace_import_cli_live.py`           |
| `AAP_WORKSPACE_SEED_OPERATOR_LIVE`        | `tests/test_workspace_seed_operator_live.py`        |
| `AAP_WORKSPACE_MEDIA_SEED_LIVE`           | `tests/test_media_seed_workspace_live.py`           |
| `AAP_SEED_PARENT_OPERATOR_LIVE`           | `tests/test_seed_parent_operator_live.py`           |
| `AAP_IDENTITY_E2E_FIXTURE_LIVE`           | `tests/test_identity_e2e_live.py`                   |
| `AAP_IDENTITY_SEED_SELECTION_LIVE`        | `tests/test_identity_seed_selection_live.py`        |
| `AAP_LEGACY_VIDEO_FENCE_LIVE`             | `tests/test_legacy_video_fence_live.py`（另设 `AAP_LEGACY_VIDEO_FENCE_API_SOURCE_REVISION`，最后单跑，见[旧视频围栏](../concepts/module-deployment#legacy-video-postgres-fence)） |

  隔离排查围栏用 `apps/api/.venv/bin/python -m scripts.video_worker_fence --input-file <JSON>` 与 `scripts.video_worker_observation`。
- **Identity 整模块冷验收**：非 editable 安装 `yoao-identity` 指向 `AAP_IDENTITY_RUNTIME_PYTHON`，构建 `apps/identity/Dockerfile` 与 `infra/docker/Dockerfile.api`（标签 `org.aap.acceptance=identity-admission`，配置 `AAP_IDENTITY_{RUNTIME,API_RUNTIME}_{IMAGE,IDENTITY}`），设 `AAP_IDENTITY_LIVE_ACCEPTANCE=1` 分别跑 `test_identity_module_assembly_live.py::test_complete_compose_remote_api_workers_restart_and_restore` 与 `test_complete_identity_migration_roundtrip`（跳过不算通过）。转发诊断见[诊断 macOS 宿主机转发](../troubleshooting/local-acceptance-runtime#host-forwarding-diagnostics)。
- **视频消费者容器与原件回收**：
  - `apps/api/.venv/bin/python scripts/verify_video_consumers_containers.py --profile smoke --output .worktree/video-containers.json`（`AAP_VIDEO_CONSUMER_{API,MEDIA_CONTROL,MEDIA_WORKER,CLEANUP}_IMAGE`，同 24 位 hex `org.aap.acceptance-id`；另有 `capacity`、`media-handoff`）；图片角色对照用 `scripts/verify_legacy_image_runtime.py`。
  - 原件回收复验：`apps/api/.venv/bin/python scripts/verify_module_data_boundary.py --reclamation-only --output .worktree/reclamation-acceptance.json`。

## Python SDK：仓内契约和发行物

将已校验 `yoao-backend-runtime` wheel 放入 `.artifacts/python/plugin-sdk/` 后运行：

```bash
python3.11 scripts/test-sdk-distributions.py "$(mktemp -d)/sdk-reports"
```

在仓库外临时环境构建并测试 SDK 与五个共享契约包（先装 core 测离线发现与缺 CLI extra 报错，再装完整 wheel 跑测试与三组便携向量；两份 JUnit 须恰好覆盖仓内收集清单，缺项/重复/跳过均失败）。

## 在线学习与训练执行器测试

1. **执行器单测（无 DB）**：
   ```bash
   cd apps/training-executor
   uv run --with pytest --with pytest-asyncio pytest
   ```
   原生增强预览需设置 `PREVIEW_TEST_BASE` 指向校验过的 `yolo11n.pt`（默认 `/models/yolo11n.pt`，缺文件跳过不算通过）。
2. **控制面 API 测试**：
   ```bash
   pnpm dev:worktree -- exec --mode test -- \
     bash -lc 'cd apps/api && .venv/bin/python -m pytest -k training -v'
   ```
3. **真实链路验收**：按[在线学习联调](../tutorials/local-dev#在线学习与训练执行器联调-可选)与[实例分割在线学习验收](./validate-segmentation-online-learning)完成真实训练、回流与发布。

### 本地执行器交接与负载观测

在仓库根运行受控 CPU 交接验收（独立 venv，不继承 API 路径/DB 凭据）：

```bash
UV_PROJECT_ENVIRONMENT="$PWD/.artifacts/training-handoff-venv" \
  uv sync --locked --project apps/training-executor --only-group handoff
AAP_TRAINING_EXECUTOR_HANDOFF_ACCEPTANCE=1 \
  apps/api/.venv/bin/python scripts/verify_module_data_boundary.py \
  --workspace-consumer-profile default \
  --test-file tests/test_training_executor_handoff.py::test_live_executor_claim_replay_competition_cancel_and_finish_replay \
  --output .artifacts/test-results/training-handoff.json
```

## 数据集、存储迁移与只读站点 Agent 测试

1. **只读原语与站点 Agent 单测（无 DB/Redis）**：
   ```bash
   PYTHONDONTWRITEBYTECODE=1 \
   PYTHONPATH=apps/storage-agent:apps/_shared/filesystem_read/src:apps/_shared/site_agent_contract/src \
   apps/api/.venv/bin/python -m pytest --import-mode=importlib \
     apps/_shared/filesystem_read/tests \
     apps/_shared/site_agent_contract/tests \
     apps/storage-agent/tests -p no:cacheprovider
   ```
2. **双 bridge 隔离拓扑演练**（`--scenario basic | recovery | replicas`，残留清理用同路径 `--cleanup`）：
   ```bash
   pnpm dev:worktree -- exec --mode test -- \
     apps/api/.venv/bin/python scripts/verify_site_agent.py \
     --state /tmp/aap-site-agent-verify \
     --runtime-image "$SITE_AGENT_RUNTIME_IMAGE_ID" \
     --scenario basic
   ```
3. **资源基线脚本**（仅限空库 `e2e`/`test`）：[工作台分页](../reference/dataset-workbench-benchmark) · [目录扫描](../reference/dataset-scan-benchmark) · [目录原图读取](../reference/dataset-read-benchmark) · [本地增量同步](../reference/dataset-sync-benchmark) · [训练准备](../reference/dataset-training-benchmark)。

## 超大图金字塔与瓦片调度测试

窄单测：

```bash
pnpm --filter web exec vitest run \
  src/pages/Workbench/stage/imagePyramid.test.ts \
  src/pages/Workbench/stage/imageTileScheduler.test.ts \
  src/pages/Workbench/stage/useWorkbenchImageSource.test.ts \
  src/pages/Workbench/stage/useImageTileScheduler.test.tsx \
  src/pages/Workbench/stage/useImageStageFit.test.ts \
  src/pages/Workbench/stages/image/ImageWorkbench.test.tsx
```

50MP/200MP 浏览器回归用 `P-LARGE-IMG` / `DS-LARGE-IMG` 夹具（见[可复现开发夹具](/dev/concepts/image-pyramid-assets#可复现开发夹具)）：断言 `required` 大图自动加载不发 `original` 请求、平移缩放后 stale commit / retained bytes / live bitmap 平稳且离开任务归零、切不同长宽比大图不渲染已释放旧瓦片且 Minimap 与缩放浮条不遮挡。

完整浏览器 E2E、Mask/AI 与点云专项见 [E2E README](https://github.com/YOAO-Labs/YOAO/blob/dev/apps/web/e2e/README.md)。
