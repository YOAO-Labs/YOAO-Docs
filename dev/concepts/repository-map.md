---
title: 仓库地图：模块归属与调用链
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-26
---

# 仓库地图：模块归属与调用链

> 本文回答「一个行为改哪里、沿着哪些真实符号走」，不重复角色矩阵（见[可见性与权限](./visibility-and-permissions)）或逐切片细节（见[后端分层](./backend-layers)）。正常月报由 Python `app/services/audit_summary.py` 本地归并；`apps/audit-summary` 与 `apps/api/experiments` 仅为隔离实验（[ADR-0090](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0090-module-languages-and-audit-summary-process.md)）。

## 1. 顶层结构与依赖方向

| 区域 | 位置 | 职责与允许依赖 |
| :--- | :--- | :--- |
| 前端页面 / 状态 / 授权 | `apps/web/src/pages/**`、`Workbench/state/**`、`hooks/useProjectAccess.ts` | 页面 → hooks → API client → 生成类型；URL/几何状态保持纯函数；授权仅消费后端能力集 |
| API 路由 / 工作流 / 服务 / Worker | `apps/api/app/{api/v1,application,services,workers}/**` | 路由 → 工作流/服务；服务禁反导入口/工作流/worker；项目授权在 `project_access`，任务准入在 `task_access`，聚合在 `project_aggregates` |
| ML 共享运行时与掩码工具 | 外部 `Plugin-SDK/packages/inference/{runtime,mask-utils}`（固定 wheel） | `ManagedLruPool` 池内核、RLE/多边形无状态工具 |
| 共享纯契约包 | `apps/_shared/{protocol_v2,task_contract,training_contract,filesystem_read,site_agent_contract,workspace_contract,audit_contract}` | 推理协议、视觉任务词表、训练参数快照、Linux `openat2` 只读锚点、站点 Agent 契约、Project 只读快照、审计请求上下文 |
| 可移植领域所有者 | `apps/{identity,workspace,notifications,inference,assets-catalog,assets-source,assets-media,assets-cleanup,media-probe}` | 独立契约、portable manager 与版本化 PostgreSQL 能力（完整演进状态见[模块部署](./module-deployment)） |
| 独立执行进程 | `apps/training-executor`、`apps/storage-agent` | 拉取式训练监督器（OS flock 独占 GPU）；出站 HTTPS 只读站点 Agent（零入站监听） |
| 事务数据能力 | `apps/api/alembic/sql/0190*` 起 | 同库冻结 SQL/JSON 能力 |
| 官方推理与训练插件 | 外部 `YOAO-Plugins/plugins/{inference,trainer}/*` | 独立容器镜像与权重声明（见[官方插件目录](/plugins/official/)） |

## 2. 授权真值与核心所有者索引

| 能力域 | 唯一权威入口 / 所有者 | 关键约束 |
| :--- | :--- | :--- |
| **项目与平台权限** | `yoao_workspace_contract.access`（纯值）+ `services/project_access.py`（`resolve_project_access`、`is_privileged_for_project`）+ `services/project_aggregates.py` | 每次重读账号与项目，未知角色 fail closed；前端 `useProjectAccess`/`RequireProjectAccess` 不重算矩阵 |
| **任务访问与写围栏** | `services/task_access.py`、`services/project_write_guard.py`、`services/labeling_write_guard.py` | 统一锁序：账号 → 项目 → 成员 → 批次/任务；推理候选由 `ApplyPredictionResultPort` 经 `labeling_write_scope` 复核 |
| **Identity 所有者** | `apps/identity/src/yoao_identity/*` + `services/identity_*` | 承接会话、API Key、邀请（配 `identity-mail-v2`）、目录/导出、批量 `resolve_briefs`（ADR-0129）、分组、自助注销、管理员密码重置/角色变更/停用/软删/离职、运维 provisioning 与同事务账号锁（ADR-0131/0132） |
| **Workspace 所有者** | `apps/workspace/src/yoao_workspace/*` + `services/workspace_*` | 承接项目/模板配置与查询、访问上下文、成员命令与目录/提及、类别重命名、指南素材受管引用与项目删除/素材解绑 |
| **Assets 与媒体** | `apps/assets-{catalog,source,media,cleanup}`、`apps/media-probe`、`services/task_uploads.py`、`services/image_pyramid.py` | 目录/空间/上传/连接器导入/视频与图片派生经原生能力与受限 LOGIN 驱动；`apps/assets-cleanup` 轮询清理 outbox |
| **Inference 与编排** | `yoao_inference.{pipeline_manager,preannotate,capabilities,gpu}`、`services/ml_routing/`、`application/ml_registry_deletion.py` | 命名预标 CRUD/apply、能力快照、路由/GPU 仲裁与 registry 删除清项目主绑定 |
| **Labeling / 质检 / 通知** | `application/{task_lifecycle,task_review,task_submission,annotation_*,candidate_decision,quality_execution,raster_mask_retention}.py`、`services/{annotation_evidence,labeling_assignment}.py`、`apps/notifications` | 所有写命令消费 actor UUID 与值端口；通知写/偏好/已读/删由 `yoao_notifications_v1` 持有；作业读取/取消/重试走 `async_job_contracts` |

## 3. 核心调用链速查

### 3.1 进入标注 → 编辑提交 → 异步处理 → 通知

1. **路由与鉴权**：`apps/web/src/App.tsx` → `RequireProjectAccess` → `app/deps.py::get_current_user`（AUTH 准入后读取 Identity 主体上下文，ADR-0130）→ `resolve_project_access()`。
2. **取题与上下文**：`services/scheduler.py` + `services/task_lock.py`；媒体摘要经 `TaskMediaSummaryReader`，视频共享上下文经 `VideoContextReader`，点云清单经 `application/point_cloud_manifest.py`。
3. **工作台编辑与写入**：`WorkbenchShell.tsx` / `useWorkbenchShellModel.tsx`（导航 `taskNavigation.ts`、Mask `useMaskMutationWorkflows.ts`、视频追踪种子 `useTrackerSeedCollection.ts`）→ 后端 `application/annotation_{create,mutation,cross_frame}.py`、`candidate_decision.py`、`mask_mutation.py` 与 `task_{lifecycle,review,submission}.py`。
4. **领域执行派发与终态**：各域通过纯端口注入 Celery 适配器（`BatchPredictionDispatcher`、`QualityJobDispatcher`、`MediaJobDispatcher`、`TrainingDatasetDispatcher`、`JobExecutionControl`、`PredictionRetryDispatcher`、`VideoTrackerJobDispatcher`）；`workers/signals.py` 将失败/撤销交给 `application/job_terminal.py` 路由至各域 `reconcile_job_terminal`。
5. **通知派送**：审核/生命周期通知在 `commit()` 后 `publish_committed()`；通用作业终态按 `async_job_notify.py` 既有合同写入并发布；讨论通知实时复核当前成员与任务可见性；写/偏好/已读/删均走 `yoao_notifications_v1`。

### 3.2 ML Backend 调用链

`apps/_shared/protocol_v2`（协议 schema/词表）→ `Plugin-SDK` `ManagedLruPool`（池内核）→ 各插件本地 `model_pool.py`/`gpu_lifecycle.py` → 平台 `services/ml_client.py` + `api/v1/ml_backends.py`；共享预测上下文/ROI/进度收敛于 `prediction_{context,roi,progress}.py`，批量清空由 `application/bulk_clear_preannotate.py` 组合。

### 3.3 在线学习与训练调用链

`ProjectTaskSourceReader`（单 SQL 固定事实）→ `training_datasets.py` + `workers/training_dataset.py`（物化上传）→ `training_runs.py` / `training_studies.py`（借 `training_{adapters,claims,artifacts}` 调度）→ `apps/training-executor`（轮询 `/api/v1/internal/training`，OS flock 独占 GPU，上传产物与观测）→ `application/trained_model_deployment.py` + `FreezeModelReferencePort`（安装试用与发布）→ `model_lineage.py`、`sample_evaluation_sources.py`、`active_learning_{pool,references}.py`（谱系、评估与主动选样）。详见[在线学习与训练体系](./training-datasets)。

### 3.4 数据集、存储与只读站点 Agent 调用链

- **连接器与用途绑定**：`storage_connection.py`（Fernet + `connector_guard.py` SSRF 白名单）、`storage_location.py`、`dataset_binding_change.py`、`storage_access.py` / `storage_maintenance.py`。
- **扫描与增量同步**：`dataset_scans.py`、`dataset_registration.py`、`dataset_source_{changes,revisions,sync}.py`（底层调用 `filesystem_read`、`sources/{s3,sftp}_reference.py`、`agent_storage.py`）。
- **站点 Agent 与备用来源**：`apps/storage-agent` ↔ `api/v1/site_agent_transport.py`（`agent_transport.py`）+ `dataset_reference_replicas.py`。
- **原件、缓存、质量与迁移**：`original_{sources,binary,playback,cache}.py`、`managed_original_{creation,retirement,retention,verification,reclaim}.py`、`dataset_workbench.py`、`dataset_quality*.py`、`storage_migration_*.py`、`storage_usage*.py`（详见[存储位置、连接器与用途绑定](./storage-connections)）。

## 4. 测试与改动对齐约定

完整测试命令见[测试指南](/dev/testing)。改动对齐要点：
- 项目路由统一在 `resolve_project_access` 做授权；带领域账本的异步作业在 `application/job_terminal.py` 绑定回填器。
- 前端纯 URL/几何规则下沉至 `*UrlState.ts` 与纯单测，页面测试优先在 MSW 边界描述响应；ML CPU 平台契约套件由 `scripts/run-ml-cpu-tests.sh` 运行，独立插件套件在插件仓运行。
- 共享包新增能力前先确认消费方同契约；per-model 语义留在插件本地。

## 公开契约与入口台账

完整公开操作以 `apps/api/openapi.snapshot.json` 为准（`api/guides/_routes.generated.md` 仅为源码装饰器索引）。数据写入见[权威数据与写入所有权](./backend-layers#权威数据与写入所有权)，外部状态见[存储台账](../reference/storage-buckets#对象前缀所有者与删除边界)。

### 主 API HTTP 覆盖

| 入口家族 | paths | operations | 覆盖 |
| :--- | ---: | ---: | :--- |
| identity | 52 | 61 | auth、邀请、me、users、groups、API keys、头像 |
| workspace | 31 | 41 | projects、项目模板、保存的流水线、指南资产 |
| assets | 40 | 51 | datasets、scenes、videos、files、存储连接器 |
| labeling | 123 | 138 | tasks、batches、annotations、history、comments、feedback |
| inference / tracking / quality | 82 | 94 | ML registry/pool、能力/集成、predictions、tracker、Mask/点云质检、格式与 alias 统计 |
| learning | 87 | 105 | dataset、run/study/executor/preview、recipe、evaluation、active-learning、model/policy |
| insights | 34 | 37 | Data Manager、dashboard、performance、task views、search、analytics |
| supporting | 36 | 41 | notifications、storage、settings、jobs、audit、bug reports、health |
| **合计** | **485** | **568** | operationId 全部唯一；57 tag、872 schema |

非公开/特殊 HTTP 入口：

| 边界 | 当前注册 | 导出与准入 |
| :--- | :--- | :--- |
| 应用隐藏 HTTP | `GET /metrics`、`GET /api/v1/internal/metrics-targets` | 不导出 OpenAPI |
| 受控 seed | 21 操作（19 POST / 2 GET，`/api/v1/__test/seed/*`） | 仅非生产且开启 `E2E_SEED_ENABLED` 时挂载，逐请求校验测试库；不入公开快照 |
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

`workers/celery_app.py` 覆盖 **36 个 task-bearing 模块、56 个 first-party tasks、26 个 beat 定时项**（另含 `signals` 与 `heartbeat` bootstep；全 JSON 序列化、UTC 调度）：

| 家族 | task-bearing 模块（task 数） | tasks | beat 项 |
| :--- | :--- | ---: | ---: |
| 推理 / 追踪 / 控制 | `tasks`(1)、`predictions_retry`(1)、`frame_preannotate`(4)、`video_tracker`(1)、`ml_health`(3) | 10 | 3 |
| 素材派生 | `media`(8)、`image_pyramid`(2) | 10 | 2 |
| 质检 / Mask 执行 | `video_track_quality`(1)、`mask_qc`(1)、`point_cloud_quality`(1)、`mask_repair`(2)、`mask_format_import`(1) | 6 | 0 |
| 导入 / 建题 / 导出 | `dataset_import`(1)、`create_tasks`(1)、`cross_frame_job`(1)、`export`(1)、`training_dataset`(1) | 5 | 0 |
| 学习编排 / 保留 | `sample_evaluations`(2)、`active_learning`(2)、`learning_policy`(1)、`training_study`(1)、`training_preview_cleanup`(1)、`training_observability_cleanup`(1) | 8 | 6 |
| 支撑持久化 / 维护 | `cleanup`(4)、`audit`(1)、`audit_partition`(2)、`task_events`(1)、`presence`(1)、`deactivation`(1)、`notification_delivery`(1)、`identity_mail_v2_delivery`(1)、`analytics`(1)、`async_jobs_cleanup`(1)、`export_cleanup`(1)、`prediction_partition`(1)、`feedback_reconcile`(1) | 17 | 15 |

静态 exact-name 路由（共 52 条，其余走 `default` 或动态队列）：`default`(11)、`ml`(3)、`media`(16)、`image-pyramid`(1)、`cleanup`(8)、`gpu`(1)、`export`(2)、`ml.cpu`(2)、`audit`(2)、`maintenance`(5)、`gpu.control`(1)。禁止在未迁移在途消息时改名或重排签名（如 `app.workers.point_cloud_quality.run`、`app.workers.video_track_quality.run`）。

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
| 诊断 / 契约 / 产物工具 | `audit_project_roles`、`benchmark_image_pyramid`、`check_removed_service_modules`、`dump-openapi`、`freeze_gpu_ledger_lua`、`validate_gpu_arbitration` |

> 训练执行器 `python -m training_executor.worker` 为独立 HTTP 拉取进程；`yoao` CLI/TUI 仅消费公开 HTTP/WS（管理员用 `yoao plugins` 管插件）。

### 独立服务与契约真值

- **官方插件**：Grounded-SAM2、SAM3、YOLO、LibreYOLO、RapidOCR、ONNXTools 维护于 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference)；自定义插件 SDK 见 [Plugin-SDK](https://github.com/YOAO-Labs/Plugin-SDK)。
- **独立素材探测**：`apps/media-probe` 提供 3 项版本化探测操作与 health（见[素材探测](/api/guides/media-probe)）。

| 合同 | Canonical Source |
| :--- | :--- |
| HTTP 请求 / 响应 | `apps/api/app/schemas/*.py`；`scripts/export_openapi.py` 导出 `openapi.snapshot.json` |
| 预标注请求 / stage | `yoao_inference.preannotate` |
| 几何 / tool bindings / attributes / calibration | `schemas/_jsonb_types.py` |
| 视频媒体元信息 | `schemas/task.py::VideoMetadata` |
| 独立素材探测 wire | `apps/media-probe/src/yoao_media_probe/protocol.py` + `openapi.json` |
| 视觉任务词表与归一化 | `apps/_shared/task_contract` |
| ML wire / lifecycle / masks | `apps/_shared/protocol_v2` |
| 冻结训练 / preview / observation / budget / model return | `apps/_shared/training_contract` |

> 部分 API DTO 与本地 contracts 仍含 Session/ORM 耦合，跨语言提取条件以[后端分层](./backend-layers#跨语言提取前的条件)为准。
