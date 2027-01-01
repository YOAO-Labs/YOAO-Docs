---
title: 仓库地图：模块归属与调用链
audience: [dev]
type: reference
status: stable
last_reviewed: 2027-01-01
---

# 仓库地图：模块归属与调用链

> 本文回答「一个行为改哪里、沿着哪些真实符号走」，不重复角色矩阵（见[可见性与权限](./visibility-and-permissions)）或逐切片细节（见[后端分层](./backend-layers)）。正常月报由 Python `app/services/audit_summary.py` 本地归并。

## 1. 顶层结构与依赖方向

| 区域 | 位置 | 职责与允许依赖 |
| :--- | :--- | :--- |
| 前端页面 / 状态 / 授权 | `apps/web/src/pages/**`、`Workbench/state/**`、`hooks/useProjectAccess.ts` | 页面 → hooks → API client → 生成类型；URL/几何状态保持纯函数；授权仅消费后端能力集 |
| 桌面端外壳与原生层 | `apps/desktop/`（Electron）、`native/crates/{yoao-os,yoao-host,yoao-native-py}`（Rust） | 个人桌面版 Electron 壳层（`yoao-asset://` 直读、目录授权、图形策略、更新卸载与远端计算桥接）与跨平台原生 OS 原语 / 本机监督器（Windows AppContainer、macOS Seatbelt、安全根、按需 worker 与回环网关） |
| API 路由 / 装配 / 工作流 / 服务 / Worker | `apps/api/app/{api/v1,assembly,application,services,workers}/**` | 路由 → 工作流/服务；`assembly/` 按 `YOAO_EDITION`（`team`/`personal`）声明式装配路由、Celery includes/beat、迁移与 Compose 叠加；服务禁反导入口/工作流/worker；项目授权在 `project_access`，任务准入在 `task_access`，聚合在 `project_aggregates` |
| ML 共享运行时与掩码工具 | `packages/plugin-sdk-python`（独立发布为 `yoao-plugin-sdk` wheel） | `ManagedLruPool` 池内核、RLE/多边形无状态工具 |
| 共享包与外部 SDK | `packages/{python-sdk,plugin-sdk-python,plugin-sdk-js,site-storage,server-core}`（边界见 `packages/README.md`） | `packages/python-sdk` 对外发布 `yoao-sdk`（内置统一 `yoao.contracts.*` 便携契约目录 `packages/python-sdk/contracts/{task,lifecycle,plugin,inference,training,protocol_v2}`）；`packages/plugin-sdk-python` 与 `packages/plugin-sdk-js` 独立发布 `yoao-plugin-sdk` 与 `@yoao/plugin-sdk`（`pnpm-workspace.yaml` 含 `apps/web`、`apps/desktop` 与 `packages/plugin-sdk-js`）；`packages/site-storage`（零依赖）与 `packages/server-core` 标记私有（internal）；`filesystem_storage.py` 安全读统一委托 `yoao-site-storage`，请求审计上下文 `RequestAuditContext` 归入 `apps/storage-gateway` |
| 核心独立模块 | `apps/{inference,storage-gateway,media,mask-store,media-probe}` | 保留跨语言优化与安全/算力隔离边界的核心服务（详见[核心模块边界与按需部署](./module-deployment)） |
| 独立执行进程 | `apps/training-executor`、`apps/storage-agent` | 拉取式训练监督器（OS flock 独占 GPU）；出站 HTTPS 只读站点 Agent（零入站监听） |
| 官方插件仓库 | 外部 `YOAO-Plugins/plugins/{inference,trainer,format-adapter,theme}/*` | 13 个官方插件、独立容器镜像、权重声明与双语 `README`/`INSTALL`（见[官方插件目录](/plugins/official/)） |

## 2. 授权真值与核心所有者索引

| 能力域 | 唯一权威入口 / 所有者 | 关键约束 |
| :--- | :--- | :--- |
| **项目与平台权限** | `yoao_server_core.workspace.access`（纯值）+ `services/project_access.py`（`resolve_project_access`、`is_privileged_for_project`）+ `services/project_aggregates.py` | 每次重读账号与项目，未知角色 fail closed；前端 `useProjectAccess`/`RequireProjectAccess` 不重算矩阵 |
| **任务访问与写围栏** | `services/task_access.py`、`services/project_write_guard.py`、`services/labeling_write_guard.py` | 统一锁序：账号 → 项目 → 成员 → 批次/任务；推理候选由 `ApplyPredictionResultPort` 经 `labeling_write_scope` 复核 |
| **Identity / Workspace（单体域）** | `services/identity_*`、`services/workspace_*`、`services/project_*` | 账号、会话、API Key、邀请、分组、项目/模板配置、成员与指南素材均归 `apps/api` 单体维护（历史 `app/modules/` 包装层正按 ADR-0211 分波次简化） |
| **媒体与存储（核心独立边界）** | `apps/{storage-gateway,media,mask-store,media-probe}`、`services/assets_catalog.py`、`services/task_uploads.py`、`services/image_pyramid.py` | 媒体派生、掩码字节、连接器 I/O 与无状态探测保留独立边界；目录与空间查询留在 API 单体；`assets-cleanup` 进程轮询清理 outbox |
| **Inference 与编排（核心独立边界）** | `apps/inference`（`yoao_inference.{pipeline_manager,preannotate,capabilities,gpu}`）、`services/ml_routing/`、`application/ml_registry_deletion.py` | 命名预标 CRUD/apply、能力快照、路由/GPU 仲裁与 registry 删除清项目主绑定 |
| **Labeling / 质检 / 通知（单体域）** | `application/{task_lifecycle,task_review,task_submission,annotation_*,candidate_decision,quality_execution,raster_mask_retention}.py`、`services/{annotation_evidence,labeling_assignment}.py` | 所有写命令消费 actor UUID 与值端口；作业读取/取消/重试走 `async_job_contracts` |

## 3. 核心调用链速查

### 3.1 进入标注 → 编辑提交 → 异步处理 → 通知

1. **路由与鉴权**：`apps/web/src/App.tsx` → `RequireProjectAccess` → `app/deps.py::get_current_user`（AUTH 准入后读取 Identity 主体上下文，ADR-0130）→ `resolve_project_access()`。
2. **取题与上下文**：`services/scheduler.py` + `services/task_lock.py`；媒体摘要经 `TaskMediaSummaryReader`，视频共享上下文经 `VideoContextReader`，点云清单经 `application/point_cloud_manifest.py`。
3. **工作台编辑与写入**：`WorkbenchShell.tsx` / `useWorkbenchShellModel.tsx`（导航 `taskNavigation.ts`、Mask `useMaskMutationWorkflows.ts`、视频追踪种子 `useTrackerSeedCollection.ts`）→ 后端 `application/annotation_{create,mutation,cross_frame}.py`、`candidate_decision.py`、`mask_mutation.py` 与 `task_{lifecycle,review,submission}.py`。
4. **领域执行派发与终态**：各域通过纯端口注入 Celery 适配器（`BatchPredictionDispatcher`、`QualityJobDispatcher`、`MediaJobDispatcher`、`TrainingDatasetDispatcher`、`JobExecutionControl`、`PredictionRetryDispatcher`、`VideoTrackerJobDispatcher`）；`workers/signals.py` 将失败/撤销交给 `application/job_terminal.py` 路由至各域 `reconcile_job_terminal`。
5. **通知派送**：审核/生命周期通知在 `commit()` 后 `publish_committed()`；通用作业终态按 `async_job_notify.py` 既有合同写入并发布；讨论通知实时复核当前成员与任务可见性。

### 3.2 ML Backend 调用链

`packages/python-sdk/contracts/protocol_v2`（`yoao.contracts.protocol_v2` 协议 schema/词表）→ `yoao-plugin-sdk`（`packages/plugin-sdk-python`）`ManagedLruPool`（池内核）→ 各插件本地 `model_pool.py`/`gpu_lifecycle.py` → 平台 `apps/inference/src/yoao_inference/backend_transport.py` + `services/ml_routing/` + `api/v1/{ml_backends,admin_ml_integrations,admin_plugin_deployments}.py`；共享预测上下文/ROI/进度收敛于 `prediction_{context,roi,progress}.py`，批量清空由 `application/bulk_clear_preannotate.py` 组合。推理服务在团队版与个人版统一通过插件市场安装或直连插件注册接入（见 [ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md)）。

### 3.3 在线学习与训练调用链

`ProjectTaskSourceReader`（单 SQL 固定事实）→ `training_datasets.py` + `workers/training_dataset.py`（物化上传）→ `training_runs.py` / `training_studies.py`（借 `training_{adapters,claims,artifacts}` 调度）→ `apps/training-executor`（轮询 `/api/v1/internal/training`，OS flock 独占 GPU，上传产物与观测）→ `application/trained_model_deployment.py` + `FreezeModelReferencePort`（安装试用与发布）→ `model_lineage.py`、`sample_evaluation_sources.py`、`active_learning_{pool,references}.py`（谱系、评估与主动选样）。详见[在线学习与训练体系](./training-datasets)。

### 3.4 数据集、存储与只读站点 Agent 调用链

- **连接器与用途绑定**：`storage_connection.py`（Fernet + `connector_guard.py` SSRF 白名单）、`storage_location.py`、`dataset_binding_change.py`、`storage_access.py` / `storage_maintenance.py`。
- **扫描与增量同步**：`dataset_scans.py`、`dataset_registration.py`、`dataset_source_{changes,revisions,sync}.py`（底层调用 `yoao_site_storage`、`sources/{s3,sftp}_reference.py`、`agent_storage.py`）。
- **站点 Agent 与备用来源**：`apps/storage-agent` ↔ `api/v1/site_agent_transport.py`（`agent_transport.py`）+ `dataset_reference_replicas.py`。
- **原件、缓存、质量与迁移**：`original_{sources,binary,playback,cache}.py`、`managed_original_{creation,retirement,retention,verification,reclaim}.py`、`dataset_workbench.py`、`dataset_quality*.py`、`storage_migration_*.py`、`storage_usage*.py`（详见[存储位置、连接器与用途绑定](./storage-connections)）。

## 4. 测试与改动对齐约定

完整测试命令见[测试指南](/dev/testing)。改动对齐要点：
- 项目路由统一在 `resolve_project_access` 做授权；带领域账本的异步作业在 `application/job_terminal.py` 绑定回填器。
- 前端纯 URL/几何规则下沉至 `*UrlState.ts` 与纯单测，页面测试优先在 MSW 边界描述响应；ML CPU 平台契约套件由 `scripts/ci/run-ml-cpu-tests.sh` 运行，独立插件套件在插件仓运行。
- 共享包新增能力前先确认消费方同契约；per-model 语义留在插件本地。

## 公开契约与入口台账

完整公开契约以 `apps/api/openapi.snapshot.json` 为准；实时全量路由索引与最新模块、路由计数见自动生成的[全部路由索引](/api/guides/_routes.generated)（`api/guides/_routes.generated.md`）。数据写入见[权威数据与写入所有权](./backend-layers#权威数据与写入所有权)，外部状态见[存储台账](../reference/storage-buckets#对象前缀所有者与删除边界)。

### 主 API HTTP 覆盖

| 入口家族 | 覆盖业务域与核心模块 |
| :--- | :--- |
| identity | auth、邀请、me、users、groups、API keys、头像 |
| workspace | projects、项目模板、保存的流水线、指南资产 |
| assets | datasets、scenes、videos、files、存储连接器 |
| labeling | tasks、batches、annotations、history、comments、feedback |
| inference / tracking / quality | ML registry/pool、能力/集成、predictions、tracker、Mask/点云质检、格式与 alias 统计 |
| learning | dataset、run/study/executor/preview、recipe、evaluation、active-learning、model/policy |
| insights | Data Manager、dashboard、performance、task views、search、analytics |
| supporting | plugins、plugin-deployments（集中部署器/任务）、remote-nodes、notifications、storage、settings、jobs、audit、bug reports、health |

非公开/特殊 HTTP 入口：

| 边界 | 当前注册 | 导出与准入 |
| :--- | :--- | :--- |
| 应用隐藏 HTTP | `GET /metrics`、`GET /api/v1/internal/metrics-targets` | 不导出 OpenAPI |
| 受控 seed | `/api/v1/__test/seed/*`（按业务夹具注册，详见 `_test_seed.py`） | 仅非生产且开启 `E2E_SEED_ENABLED` 时由 `assembly/modules/platform.py` 挂载，逐请求校验测试库；不入公开快照 |
| 训练 executor HTTP | 10 POST（属上表 learning 子集） | 导出 OpenAPI，使用 executor token，Nginx edge 阻断 internal 前缀 |
| 框架文档 | `/openapi.json`、`/docs`、`/docs/oauth2-redirect`、`/redoc` | 框架默认入口 |

### WebSocket 入口

| path | 职责 |
| :--- | :--- |
| `/ws/projects/{project_id}/preannotate` | 项目预标注进度（含当前访问重查） |
| `/ws/batches/project/{project_id}` | 项目批次进度 |
| `/ws/prediction-jobs` | 预测作业进度 |
| `/ws/video-tracker-jobs/{job_id}` | 视频追踪作业进度与可见性 |
| `/ws/ml-backend-stats` | backend 运行观察 |
| `/ws/notifications` | 用户持久通知实时派送（独立 JWT 握手） |

> WebSocket 基于 Redis pub/sub，不构成持久重放账本。

### Celery 执行入口

`workers/celery_app.py` 经 `app/assembly/builders.py`（读取 `app/assembly/modules/*.py` 的 `BuiltinModuleManifest`）与 `app/modules/jobs/queue_routes.json` 装配，覆盖 **55 个 task-bearing 模块、93 个 first-party tasks、48 个声明式 Beat 定时项**（另含 `signals`、`heartbeat` bootstep 与 D3a 跨平台池守卫，仅非 Windows `prefork`/`processes` 启用 `worker_max_memory_per_child`；团队专属定时项在 `YOAO_EDITION=personal` 下跳过；全 JSON 序列化、UTC 调度）：

| 装配域（`assembly/modules/`） | 典型 task 模块 | beat 项 |
| :--- | :--- | ---: |
| `assets` | `media`、`assets_media`、`image_pyramid`、`dataset_{scan,registration,source_sync,import_delivery,quality,quality_review}`、`original_cache`、`managed_original_{verification,reclaim}`、`storage_{probe,usage,migration_inventory,migration_copy}`、`import_staging_cleanup` | 17 |
| `learning` | `training_dataset`、`training_{study,preview_cleanup,observability_cleanup}`、`sample_evaluations`、`active_learning`、`learning_policy` | 7 |
| `inference` | `tasks`、`frame_preannotate`、`predictions_retry`、`prediction_input_cleanup`、`prediction_partition`、`video_tracker`、`ml_health`、`plugin_updates` | 5 |
| `insights` | `analytics`、`feedback_reconcile` 等只读/对账维护 | 4 |
| `identity` / `labeling` / `jobs` | `deactivation`、`presence`、`create_tasks`、`cross_frame_job`、`mask_{qc,repair,format_import}`、`video_track_quality`、`point_cloud_quality`、`export`、`export_cleanup`、`jobs_dispatch`、`async_jobs_cleanup`、`task_events` | 9 |
| `audit` / `notifications` / `platform` / `workspace` | `audit`、`audit_partition`、`notification_delivery`、`notification_channel_delivery`、`cleanup`、`avatar_cleanup`、`bug_attachment_cleanup` | 6 |

静态 exact-name 路由（`app/modules/jobs/queue_routes.json` 共 **67 条**，其余走 `default` 或 `jobs.recovery` / `worker_direct` 动态队列）：`media`(18)、`cleanup`(15)、`default`(14)、`maintenance`(7)、`ml`(3)、`ml.cpu`(2)、`audit`(2)、`export`(2)、`image-pyramid`(2)、`gpu.control`(1)、`gpu`(1)。禁止在未迁移在途消息时改名或重排签名（如 `app.workers.point_cloud_quality.run`、`app.workers.video_track_quality.run`）。

### 运维 CLI 与独立执行器

| 入口 / 分类 | 所有权与提交责任 |
| :--- | :--- |
| `bootstrap_admin` | `AccountProvisioningManager` 按 exact email 创建或跳过，原子写 User 与 Audit |
| `import_images` | Assets 写 Dataset/Item；对象先上传后提交 SQL |
| `import_nuscenes_scene` | 组合 provisioning/assets/workspace/labeling，入口单 SQL 事务提交 |
| `reset_datasets` | 清 labeling 源引用与 assets 行（不删对象），入口提交 |
| `backfill_scenes` / `backfill_frame_poses` / `backfill_image_pyramids` / `backfill_task_datasets` | 分别由场景/位姿/派生/任务数据集所有者按各自提交策略执行 |
| `app.cli.video.rebuild_timetable` | 逐 item 提交并在回滚后刷新身份 |
| seed / fixture | `seed`、`seed_assets`、`seed_coco8`、`seed_large_images`、`seed_pointcloud`、`seed_scale`、`seed_video`、`nuscenes_fixture`、`prepare_e2e_db` |
| 诊断 / 契约 / 产物工具 | `audit_project_roles`、`benchmark_image_pyramid`、`dump-openapi`、`freeze_gpu_ledger_lua`、`validate_gpu_arbitration` |

> 训练执行器 `python -m training_executor.worker` 为独立 HTTP 拉取进程；`yoao` CLI/TUI 仅消费公开 HTTP/WS（管理员用 `yoao plugins` 管插件）。

### 独立服务与契约真值

- **官方插件**：6 个推理、2 个训练器、1 个格式适配器与 4 款双模主题共 13 个官方插件维护于 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins)；自定义插件 SDK 源码位于 [YOAO/packages](https://github.com/YOAO-Labs/YOAO/tree/dev/packages)（`plugin-sdk-python` 与 `plugin-sdk-js`，独立发布包见[插件开发套件](/plugins/sdk/)）。
- **独立素材探测**：`apps/media-probe` 提供 3 项版本化探测操作与 health（见[素材探测](/api/guides/media-probe)）。

| 合同 | Canonical Source |
| :--- | :--- |
| HTTP 请求 / 响应 | `apps/api/app/schemas/*.py`；`scripts/ops/export_openapi.py` 导出 `openapi.snapshot.json` |
| 预标注请求 / stage | `yoao_inference.preannotate` |
| 几何 / tool bindings / attributes / calibration | `schemas/_jsonb_types.py` |
| 视频媒体元信息 | `schemas/task.py::VideoMetadata` |
| 独立素材探测 wire | `apps/media-probe/src/yoao_media_probe/protocol.py` + `openapi.json` |
| 视觉任务词表与归一化 | `packages/python-sdk/contracts/task`（`yoao.contracts.task`） |
| 平台插件清单、资源与声明式 UI | `packages/python-sdk/contracts/plugin`（`yoao.contracts.plugin`） |
| 推理安装、路由与受控操作 | `packages/python-sdk/contracts/inference`（`yoao.contracts.inference`） |
| ML wire / lifecycle / masks | `packages/python-sdk/contracts/protocol_v2`（`yoao.contracts.protocol_v2`） |
| 冻结训练 / preview / observation / budget / model return | `packages/python-sdk/contracts/training`（`yoao.contracts.training`） |

> 普通业务域不再追求跨语言提取，仅核心独立模块保留版本化 wire 协议，详见[核心模块边界与按需部署](./module-deployment)。
