---
title: 后端分层
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-27
---

# 后端分层

## 分层规则

```mermaid
flowchart LR
    Entry["HTTP / Celery 入口"] --> Workflow["application：跨领域工作流与装配"]
    Entry --> Service["services：领域规则与账本"]
    Workflow --> Service
    Service --> Model["db/models"]
    Entry --> Schema["Schemas：请求/响应边界"]
```

**单向依赖**：入口（`api/v1`、`workers`）可调用 `application` 或 `services`，`application` 组合 `services`，`services` 调用 `db/models` 与外部端口。`services` **禁止反向导入** `app.api`、`app.workers`、`app.application` 或 `app.deps`。

## 模块语言与隔离实验

完整目标与逐模块缺口见[模块独立部署与语言替换](./module-deployment)。

- **语言策略（[ADR-0090](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0090-module-languages-and-audit-summary-process.md)）**：身份、项目、标注、学习及常规审计月报保留 Python；视频探测已独立至 `apps/media-probe`（文件流 + JSON/NDJSON 契约，授权与 SQL 写入仍归原所有者）。
- **实验隔离**：`apps/audit-summary`（Go 归并实验）与 `apps/api/experiments` 仅经独立 Compose profile / 显式实验测试启动，不进入默认或生产部署；正常月报仍由 `services/audit_summary.py` 本地执行（详见[执行器交接专项](../how-to/run-specialized-tests#本地执行器交接与负载观测)）。

## 路由（`api/v1`）

- **薄壳职责**：解析参数、执行权限守卫（`get_current_user` / `get_current_principal` / `resolve_project_access`）、调用工作流或服务、序列化响应。
- **零业务推导**：不在路由中拼装复杂 SQL 或状态机分支。
- **OpenAPI 契约完备**：端点须写 docstring 并显式声明非 200 `responses={}`。

## 应用工作流（`application/`）

`application/` 负责跨领域事务组合与端口装配，接收纯 UUID / 值对象与 `AuditOriginContext`（仅含 method/path/IP，不透传 FastAPI `Request`）。除非特别说明，工作流仍复用调用方本地 PostgreSQL `AsyncSession` 提交，不是跨语言 RPC 协议。

| 业务域 | 核心工作流 / 入口 | 编排职责与关键边界 |
| :--- | :--- | :--- |
| **作业终态与取消** | `job_terminal.py`、`job_cancellation.py` | 按 kind 路由到 `mask_qc`、`point_cloud_quality`、`mask_repair`、`mask_formats`、`training_datasets`（`TrainingDatasetCancellationPort`）的领域回填与取消；评估与主动学习维持自身失联/attempt fencing。`JobExecutionControl` 注入 Celery 非强制撤销；通用作业行由 `jobs_lifecycle_data.py` 写入（不自行提交）。 |
| **失败预测重试** | `prediction_retry.py`、`durable_prediction_retry.py` | 准入事务固定管理权、失败项、Labeling 作用域、pending Job 与 outbox；Jobs 持租约/派发账本，Labeling 持不可变 attempt 与结算；成功写入 Prediction/Meta、删失败行与结算同事务。详见[失败预测重试](/api/guides/module-data#失败预测重试)。 |
| **素材入库与建题** | `dataset_task_creation.py`、`dataset_ingest.py`、`nuscenes_import.py`、`dataset_reset.py` | 初始/追加建题通过 `LabelingTaskService` 调用冻结原生 SQL（默认每块 5000 项，持久游标断点恢复；nuScenes 关闭内部分块提交，与素材/标定共单事务）。普通上传走 `DatasetUploadWorkflow`（intent → staging ETag 条件拷贝 → 原子 Item/Labeling append）。图片尺寸回填复用 `DatasetService.set_item_dimensions`。`DatasetResetWorkflow` 仅清库不删对象。 |
| **素材解绑与删除** | `dataset_deletion.py` | 项目解绑调用 `yoao_workspace_v1.unlink_dataset`，同事务组合保留检查、Diagnostics 解绑、Assets 派生清理 outbox、Jobs 精确代次取消、Labeling 删除与计数、Audit 与回执（保留原始文件）。公开 Dataset/Item 删除走 Assets 原生命令，清理 outbox 由独立 `apps/assets-cleanup` 轮询执行（见 [ADR-0096](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0096-assets-source-deletion-and-cleanup.md)）。 |
| **项目删除与孤儿清理** | `project_deletion.py`、`project_task_cleanup.py` | 项目删除调用 `yoao_workspace_v1.delete_project` 同事务组合各 owner 清理、Audit 与回执（不删原始素材，见 [ADR-0094](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0094-transactional-project-deletion.md)）。`cleanup_annotation_orphans` 锁项目并按批次→任务→标注序修剪（默认 dry-run，NOWAIT 忙锁返回冲突）。 |
| **标注生命周期与修改** | `task_lifecycle.py`、`task_review.py`、`task_submission.py`、`annotation_create.py`、`annotation_mutation`、`annotation_cross_frame.py`、`candidate_decision.py`、`mask_annotation_slices.py` | 全部仅收 actor UUID 与值端口：单题/整批送审（默认 200 题分块）、审核认领/通过/退回、幂等创建（`Idempotency-Key` + canonical 摘要防冲突）、PATCH/DELETE/批量编辑、人工候选接受/驳回、跨帧传播/插值（按稳定 Task ID 序加锁；异步作业用 `CrossFrameBatchStager`）及 Mask 切割/恢复（30 天期限）。锁后均投影 `IdentityActorFacts` 供审计与通知。 |
| **预标注与二次推理** | `preannotation_execution.py`、`bulk_clear_preannotate.py` | `run_preannotation` 接收 `BatchPredictionRequest` 与帧派发端口，通过 `ApplyPredictionResultPort` 回写候选与分区 Meta；二次推理用不可变 `secondary_inference_result` 经 `SecondaryInferenceWritePort` 写回；批量清空由 `bulk_clear_preannotate` 组合 `annotation_cleanup`、`PredictionService.delete_for_tasks`、`jobs_lifecycle_data` 与 `BatchService`。 |
| **讨论、评论与反馈** | `annotation_comment.py`、`annotation_feedback.py`、`video_chapters.py` | 复用账号→项目→成员→批次→任务锁序并校验最新权威；评论创建同事务写反馈镜像、审计与通知行，提交后发布。软删超 7 天评论附件由 cleanup worker 批量清行与删对象（非原子）。 |
| **质检、修复与格式导入** | `quality_execution.py`、`mask_repair_execution.py`、`mask_format_import.py`、`point_cloud_quality_promotion.py` | 通过纯端口 `QualityJobDispatcher` / `QualityJobLifecycle` 解耦领域执行与 Celery；点云评估晋升使用阻塞项目锁并校验基线 revision + digest 后更新项目配置与晋升记录。 |
| **媒体清单、缩略图与 Mask GC** | `point_cloud_manifest.py`、`project_thumbnail_backfill.py`、`raster_mask_retention.py` | 点云清单组合 Labeling 链接与 Assets 标定/位姿事实；缩略图回填直接受理 Image owner 作业；Mask GC 先提交领域过期记录，再由 `mask_gc_collection` 按原生引用根与宽限批量回收（每轮最多 20 页 × 1000 项，领取上限 100 次删除）。 |
| **训练、模型部署与运维 CLI** | `trained_model_deployment.py`、`training_control.py`、`learning_policy_execution.py`、`bootstrap_admin.py`、`task_dataset_backfill.py`、`video_timetable_rebuild.py` | 模型部署采用「提交 checking → 外部安装/试用 I/O → 重取项目权威发布」多阶段模式，复用 `training_claims.project_lock` 与 `FreezeModelReferencePort`；续训/删除由 `training_control` 协调租约与引用保护；全局 ML registry 删除由 `ml_registry_deletion.py` 清除指向该 pool 的 `Project.ml_backend_pool_id`。 |

## 服务（`services/`）

### 领域子包与架构守卫

较大业务收敛在领域 package，不再堆叠平铺单文件：

| 领域子包 | 核心职责 | 内部模块分层与边界 |
| :--- | :--- | :--- |
| **`ml_routing/`** | 服务池能力指纹、加权轮询（SWRR）、路由租约账本与排空安全校验 | `contracts`/`capability`/`policy` 纯函数叶模块；`ledger` 维护 Redis 租约与熔断；`router`/`safety`/`diagnostics` 编排拓扑与快照（服务端按角色裁剪，带 `observed_at`/`partial`/`sources[]` freshness 信封，见 ADR-0051） |
| **`video_tracking/`** | 视频 AI 追踪适配器、分窗身份与候选暂存审阅 | `adapter`/`job`/`runner` 单向协作，经 `VideoTrackerJobDispatcher` 派发，不耦合 WS 路由 |
| **`exporting/`** | 项目/批次异步导出缓存、单飞锁与多格式归档打包 | `cache`/`service`/格式导出器 |
| **`data_management/`** | Data Manager 多维过滤、聚合统计与批量任务操作 | `schemas`/查询原语/批量服务；选定任务分派由 `LabelingTaskAssignmentService` 持有 |
| **`mask_formats/`** | 光栅掩码（COCO RLE / PNG 等）格式注册表、预检与流式校验 | `registry` 仅定义原语，内置适配器由 `catalog.registry` 显式装配，package root 不 eager-load |
| **`mask_qc/`** | 光栅掩码几何连通性、空洞与边界质检 | `service`（`decide_issue`）+ `execution` 状态机 |
| **`point_cloud_quality/`** | 3D 点云场景与立体框质量度量与晋升 | `service` + `execution` 状态机 |
| **`sources/`** | 外部 S3/MinIO 与 SFTP 适配器（复制导入与持续引用） | SSRF 防护、DNS 重绑定校验、主机公钥校验与条件读取 |

此外，**数据集与受控存储服务群**围绕共享包 `apps/_shared/filesystem_read`、`apps/_shared/site_agent_contract` 及 `apps/storage-agent` 构建（见[存储位置、连接器与用途绑定](./storage-connections)）；**在线学习与训练服务群**围绕 `apps/_shared/task_contract`、`apps/_shared/training_contract` 及独立拉取式执行器 `apps/training-executor` 构建；**共享原生媒体原语**由 `media_process.py` 与 `media_probe.py` 提供。

**架构守卫（CI 强制拦截）**：
1. 稳定契约与叶模块不反向导入高层编排；package `__init__.py` 不 eager-import 高层图。
2. `app.services.*` 不得反向导入 `app.api`、`app.workers`、`app.application`、`app.deps`；外部执行一律注入纯端口。
3. 历史平铺兼容层已物理删除，由 `tests/test_domain_package_architecture.py`（含全图 SCC 无环检查）、`tests/test_compat_facades.py` 与 `scripts/check_removed_service_modules.mjs` 防止回流。

### 关键领域边界与权限锁序

- **统一权限与锁序（ADR-0088、ADR-0130、ADR-0131、ADR-0132）**：
  - `yoao_workspace_contract.access` 持有纯 `ProjectAccess` 与能力枚举；`services/project_access.py`、`project_write_guard.py` 与 `task_access.py` 负责当前权威解析与同事务锁定（**锁序固定为 账号 → 项目 → 成员 → 批次/任务**）。
  - 写路径账号锁由 `IdentityAccountLockData` 调用 `yoao_identity_v1.lock_accounts_{share,update,key_share}` 绑定调用方事务并投影 5 字段只读 `IdentityActorFacts`。项目权威采用 `FOR KEY SHARE`（与所有权转移/删除的 `FOR UPDATE` 互斥，但不阻塞项目计数原子增减）；Group 指派调用 `yoao_workspace_v1.lock_group_assignment_scope`（按 Group → User 顺序与账号安全变更协调）。
  - 请求级认证上下文（`get_current_user` / `get_current_principal`）与 WebSocket 身份事实**不可替代**写事务内的锁后重读与最新权威校验。
- **Identity 可移植所有者（`apps/identity`）**：
  - 已独立承接自有 API Key（`aap-identity-keys/v1`）、核心会话（`aap-identity-sessions/v1`）、自助注销（`deactivation_*`）、完整邀请生命周期（`aap-identity-invitations/v1`，SMTP 交由 `identity-mail-v2` 异步投递）、用户目录查询/导出（`aap-identity-directory/v1`，ADR-0123）、批量摘要 `resolve_briefs`（ADR-0129）、管理员密码重置（ADR-0124）、平台角色变更（ADR-0125）、停用/恢复（ADR-0126）、软删（ADR-0127）、离职交接（ADR-0128）与运维 provisioning（ADR-0132）。
  - 在线状态（presence）与账号偏好拆分为一对一私有行，避免普通原件读取的账号锁与偏好写入争用。
  - 自助注销、管理员停用/删除与离职保持各自独立副作用（如自助注销不推凭据 generation、不转交任务）；所有降级/停用/离职共享最终超管 advisory try-lock 防并发清空最后超管。
- **Workspace 可移植所有者（`apps/workspace`）**：
  - 承接项目/模板配置与查询（ADR-0136、ADR-0139）、访问上下文（ADR-0141）、成员命令与目录/提及（`aap-workspace-membership/v1`、ADR-0140）、类别重命名（ADR-0143）及指南素材受管引用（`guide_assets_step`，Workspace 不持对象凭据，见[指南素材命令与对象能力](./module-deployment#指南素材命令与对象能力)）。
  - 所有命令通过绑定调用方 `AsyncSession` 的进程内适配器执行，默认运行凭据收紧私表 ACL（见[默认存储围栏](./module-deployment#workspace-default-private-storage)）。
- **Assets 媒体、目录、空间与导入**：
  - 目录（`AssetsCatalogGateway` / `aap-assets-associations/v1`）、空间元与标定（`aap-assets-spatial/v1`）、独立连接器导入（[ADR-0100](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0100-durable-connector-import.md)）及本地/nuScenes 运维导入（`aap-assets-operator/v1`）均由原生能力维护不可变操作回执。
  - `apps/assets-media`（`aap-assets-media/v1`、`aap-assets-images/v1`）持有视频探测/时间表/帧/分块与图片尺寸/缩略图/金字塔执行；API 经 `ImagePyramidApiPort`、`TaskMediaSummaryReader` 与 `VideoContextReader` 读取脱离 ORM 的纯值投影；独立任务上传由 `task_uploads.py` 走 `create_uploading_task` → 验证 → `publish_task_original` CAS。
- **Inference、GPU 与命名编排**：
  - `yoao_inference.gpu` 持有 GPU 策略（off/observe/enforce）、Redis 账本、签发与 fence；`ml_routing` 经 `RoutingAuthority` 消费原生 scope/attempt/control，`safety` 在未知状态下失败关闭。
  - 命名预标编排由 `PipelineManager` + `yoao_inference_pipelines_v1`（迁移 `0271`）持有；规范化请求 schema 位于 `yoao_inference.preannotate`。
  - 预测上下文、ROI 裁剪/回映与进度频道收敛在 `prediction_context.py` / `prediction_roi.py` / `prediction_progress.py`，消除同步推理与 worker 的循环导入。
- **Learning（训练、评估与主动学习）**：
  - 公共叶模块：`training_adapters`（资源/参数/模板）、`training_claims`（项目事务锁与领取准入）、`training_artifacts`（流式产物校验）、`TrainingAuthorityPort`（共享训练权限围栏）、`active_learning_references`（删除引用保护）。
  - 数据构建通过 `ProjectTaskSourceReader`（上限 20,001 题）读取不可变标注事实；评估与主动学习分别通过 `CurrentTaskSourceReader`、`LabelingActiveLearningSources` 与 `assets_active_learning_fence` 读取脱离 ORM 的来源切片并各自维护 Run/Round/Attempt 账本。
  - 业务删除仅暂存 `training_storage_cleanup.stage_deletion` 删除意图，提交后由清理器按已保存 bucket/key 回收。
- **Notifications 与 Discussion**：
  - `apps/notifications`（`yoao_notifications_v1` 迁移 `0311`/`0314`/`0316`/`0318`）持有偏好、写入、已读与删除原生能力；普通 API LOGIN 无通知表直接写权限，变更提交后由 API 发布 `notifications.sync` 或交由 delivery outbox 投递。
  - 标注贡献证据与首次审核事实统一由 `services/annotation_evidence.py` 持有。

## 模型、Schemas、Middleware 与 Workers

- **模型（`db/models`）**：仅定义 SQLAlchemy 2.0 表结构、索引约束与轻量 `@hybrid_property`，禁止写跨表查询或业务状态变更。
- **Schemas（Pydantic）**：输入（`*In`/`*Create`/`*Update`）与输出（`*Out`/`*Response`）严格分离；禁止直接透出未声明 ORM 字典，嵌套结构须用强类型子模型以保证 `@hey-api/openapi-ts` 类型精确。
- **Middleware**：`slowapi`（按 IP/用户限流）、审计写 `audit_logs`、注入 `X-Request-ID`。
- **Workers（Celery）**：定义在 `app/workers/`，Redis 作 broker 与 result backend；导出、预标注、媒体、清理与邮件均走异步，按专职队列与容器隔离消费（见[后端基础设施](./backend-infrastructure)）。

## 测试映射

| 层级 | 测试位置与方式 |
| :--- | :--- |
| **路由层** | `apps/api/tests/test_<feature>.py`（异步 `httpx.AsyncClient` 验完整 HTTP 契约与权限） |
| **服务层** | `apps/api/tests/test_<service>_service.py`（状态机、锁顺序与边界条件） |
| **领域架构** | `apps/api/tests/test_domain_package_architecture.py`（单向依赖、无环 SCC 与防回流） |
| **Workers** | `apps/api/tests/test_<task>.py`（幂等性、回滚与终态通知） |

## 权威数据与写入所有权

下表按逻辑业务聚合覆盖 `Base.metadata` 全部 **137 张映射表**（不含 `alembic_version`、索引、序列、动态分区子表与 SQL view）。入口台账见[仓库地图](./repository-map#公开契约与入口台账)，对象前缀见[存储台账](../reference/storage-buckets#对象前缀所有者与删除边界)。

| 逻辑所有者 / 聚合 | 表数 | 权威表 | 当前写入所有者 |
| :--- | ---: | :--- | :--- |
| identity | 8 | `users`, `groups`, `organizations`, `organization_members`, `api_keys`, `password_reset_tokens`, `email_verification_tokens`, `user_invitations` | identity commands、账号/组、密钥、重置/验证与邀请服务 |
| workspace | 5 | `projects`, `project_members`, `project_templates`, `project_deletion_operations`, `dataset_unlink_operations` | `project_workspace`、`project_membership`（项目计数见下文） |
| assets | 34 | `datasets`, `scenes`, `dataset_items`, `sensor_calibration_revisions`, `project_datasets`, `video_frame_indices`, `video_chunks`, `video_frame_cache`, `scene_frame_poses`, `storage_connections`, `image_pyramid_assets`, `image_pyramid_generations`, `video_chapters`, `asset_storage_deletions`, `dataset_upload_intents`, `dataset_source_deletion_operations`, `dataset_catalog_operations`, `dataset_legacy_upload_operations`, `dataset_import_operations`, `dataset_import_entries`, `dataset_import_deliveries`, `dataset_source_ingest_operations`, `dataset_source_ingest_entries`, `dataset_source_ingest_deliveries`, `dataset_spatial_operations`, `storage_connection_operations`, `dataset_operator_operations`, `asset_media_jobs`, `asset_media_operations`, `asset_media_timetable_staging`, `asset_media_garbage`, `asset_image_jobs`, `asset_image_operations`, `asset_image_garbage` | Assets Media/Source/Catalog、空间/导入/连接器、媒体与图片作业及清理所有者 |
| labeling：任务与标注 | 15 | `tasks`, `task_batches`, `task_locks`, `annotation_drafts`, `task_dataset_item_links`, `task_events`, `annotations`, `annotation_comments`, `annotation_feedbacks`, `predictions`, `prediction_metas`, `failed_predictions`, `task_append_operations`, `task_creation_operations`, `task_creation_chunks` | task/batch/assignment/lock、annotation/comment/feedback、prediction 命令与事件入库 |
| labeling：轨迹与视频执行 | 5 | `scene_tracks`, `scene_track_operations`, `scene_track_intervals`, `video_segments`, `video_tracker_jobs` | scene-track 命令、video-segment、video-tracking 及其执行账本 |
| labeling：Mask 与质检 | 16 | `raster_mask_uploads`, `ai_mask_accept_decisions`, `annotation_operations`, `annotation_lineage_edges`, `annotation_conversion_plans`, `mask_annotation_revisions`, `mask_qc_runs`, `mask_qc_issues`, `mask_review_scopes`, `mask_repair_batches`, `mask_format_imports`, `video_track_quality_runs`, `video_track_quality_issues`, `point_cloud_quality_runs`, `point_cloud_quality_issues`, `point_cloud_quality_evaluations` | raster/mutation/conversion/restore、mask QC/repair/formats、video-track 与 point-cloud quality |
| inference | 9 | `ml_backend_registry`, `project_ml_backend_pool`, `ml_backend_service_pools`, `ml_backend_pool_members`, `gpu_backend_fences`, `gpu_backend_memberships`, `gpu_backend_cancel_intents`, `gpu_arbiter_rollouts`, `project_pipelines` | ML registry/pool、GPU arbitration、pipeline template（Project 主绑定归 workspace） |
| learning：数据与配方 | 7 | `training_dataset_versions`, `project_task_datasets`, `task_dataset_version_memberships`, `training_dataset_analyses`, `training_dataset_analyzed_samples`, `training_recipes`, `training_recipe_revisions` | training datasets/analysis/recipes、project-task-dataset |
| learning：执行与观察 | 13 | `training_runs`, `training_attempts`, `training_resource_leases`, `training_events`, `training_previews`, `training_preview_resource_leases`, `training_telemetry_samples`, `training_log_chunks`, `training_studies`, `training_trials`, `learning_policies`, `learning_triggers`, `training_storage_deletions` | runs/previews/observability/studies/policies、storage cleanup |
| learning：模型与发布 | 5 | `trained_model_versions`, `trained_model_deployments`, `project_model_releases`, `project_model_selections`, `model_decisions` | trained-model 与 model-lineage |
| learning：样本评估 | 3 | `sample_evaluation_runs`, `sample_evaluation_attempts`, `sample_evaluation_samples` | `sample_evaluations` |
| learning：主动学习 | 7 | `active_learning_rounds`, `active_learning_attempts`, `active_learning_pool_members`, `active_learning_candidates`, `active_learning_decisions`, `active_learning_references`, `active_learning_feedback` | active-learning、pool/reference/feedback |
| insights | 2 | `project_task_views`, `dataset_saved_views` | Data Manager 与个人素材筛选视图 |
| supporting：作业 | 1 | `async_jobs` | `jobs_lifecycle_data` |
| supporting：审计 | 1 | `audit_logs` | audit 入库/归档所有者（历史行不可变） |
| supporting：通知 | 2 | `notifications`, `notification_preferences` | `yoao_notifications_v1` 偏好与写入能力 |
| supporting：缺陷反馈 | 2 | `bug_reports`, `bug_comments` | bug-report 所有者 |
| supporting：设置 | 1 | `system_settings` | `system_settings_service` |
| supporting：导出索引 | 1 | `export_artifacts` | exporting/cache 与到期清理 |
| **合计** | **137** | **全部 ORM 映射表** | 不按物理表名推断全部字段归属 |

- **Native 未映射表（由 `app/db/native_schema.py` 保护，不计入 137 张）**：
  - **已接受媒体与证据（14 张）**：Assets 持有图片输入/尝试、共享垃圾账本、图片清单/成员、视频清单/成员、视频输入/尝试、所选帧时间、派生帧/尝试（12 张）；Labeling 持有图片与视频 Annotation 证据表（2 张）。
  - **协调视频恢复（8 张，[ADR-0160](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0160-coordinated-video-restore.md)）**：Jobs 持有 `video_restore_fence`；Inference 持有 `video_restore_records`、`video_restore_contexts`、`video_restore_scopes`、`video_restore_attempts`、`video_restore_scope_retirements`、`video_restore_no_scope_receipts`、`video_restore_function_restore`（存在恢复状态时拒绝降级）。
- **其他说明**：`organizations`/`organization_members` 为历史预留表；`video_segments` 归 labeling 聚合；`project_task_views` 是普通 SQL 表；主动学习报告存于 Attempt JSON。

### 字段级所有权与派生视图

- `projects` 的配置/成员归 workspace；`total_tasks`/`completed_tasks`/`review_tasks`/`in_progress_tasks`/`batch_summary` 由 labeling 维护。
- `DatasetItem` 缩略图/blurhash 归 assets；`Task` 对应投影由 labeling 写入；`VideoTrackerJob` 独立于 `AsyncJob`。

| 派生数据库对象 | 类型 | 真值与维护责任 |
| :--- | :--- | :--- |
| `v_annotation_feedback_unified` | view | 标注反馈联合读投影（非写入口） |
| `mv_user_perf_daily` | materialized view | Insights 绩效投影，经维护能力并发刷新 |
| `mv_audit_bi_daily` | materialized view | Audit BI 投影，由维护任务刷新 |

## 事务与外部副作用边界

建题、删除、解绑、导入等已通过 `yoao_{identity,workspace,assets,jobs,labeling}_v1` 版本化 PostgreSQL 能力共享外层事务提交权（详见[首个带状态的数据接口](./module-deployment#首个带状态的数据接口)），但仍依赖共享 PostgreSQL。

| 用例 / 介质 | 必须保留的边界 | 不能推导出的保证 |
| :--- | :--- | :--- |
| 标注提交、审核、候选接受与证据 | 当前权威/编辑围栏下组合修改、计数、证据与审计同事务提交 | 拆成多次 RPC 后不再原子 |
| 成员撤销、邀请接受与离职交接 | 按账号→项目→成员→任务锁序重读权威，同事务提交 | 预览、旧 token 或旧快照不是最终授权 |
| 项目删除、素材解绑、类别迁移与清理 | 各 owner 命令共享调用方事务，保留引用检查与锁序 | 不得扩大删除范围或删除原始素材 |
| 建题与导入 | 普通初始建题分块提交；nuScenes 入口单事务提交 | 并非所有导入都是单事务 |
| 点云评估晋升 | 阻塞项目锁 + revision/digest 校验后同事务更新配置与审计 | gate 通过不代表可覆盖已变化配置 |
| 学习执行账本 | attempt/generation/claim 围栏跨 checkpoint 保留 | 通用 Job 状态或进度不等于领域成功 |
| SQL → broker | 连接器导入同事务写 outbox；其余保留原准入/派发序 | 无 SQL/broker 原子提交，派发可能重复 |
| 对象上传 → SQL | 上传 → 重授权 → 登记/发布 → 失败清理（头像旧对象为提交后 best effort） | SQL 回滚无法撤销已成功的 S3 PUT |
| SQL 删除意图 → 对象删除 | 业务删除与意图同事务提交，清理器按已保存 bucket/key 删除 | 不可用当前进程桶配置替代已保存身份 |
| 内容寻址 Mask | 原生引用根、生产宽限、持久删除围栏与精确终态回执 | 不可按桶 TTL 或单次扫描解除围栏 |
| 凭据代际、配额与 Redis | 沿用各自提交前写入与失败语义 | 非 SQL/Redis 分布式原子事务 |
| 通知、进度与 pub/sub | 通知表为持久真值；Redis pub/sub 仅派送/观察通道 | pub/sub 不保重放，不代表终态 |
| GPU 与模型安装 | SQL 围栏、Redis 账本与 backend 生命周期独立核验；安装分 checking → I/O → 重查提交 | lease 到期 ≠ 进程退出；安装非单事务 |
| 执行器与分析缓存 | journal/SQLite/S3/HTTP/SQL 分阶段确认；DuckDB 按 watermark 维护 | 缓存不取代 PostgreSQL 权威 |
| 审计冷归档 | 先确认归档上传成功再删热分区 | 备份建议不等于部署已启用对象锁 |

## 跨语言提取前的条件

当前多数命令仍绑定本地 `AsyncSession`、ORM、Pydantic 与部分 `HTTPException`，SCC 守卫与所有权台账不等于语言无关协议。提取模块前须先明确目标语言、批量读事实、标识、错误码、权限上下文、幂等/attempt/generation 与 Blob 身份，并证明强事务保持本地、随同迁移或已有显式新一致性设计，再实现网络适配器并验证真实进程提交、失败、重启与回退。

独立训练执行器继续使用专用 HTTP 协议（训练 6 操作 + CPU 增强预览 4 操作，含 claim 分配、heartbeat 停机指令、按名上传授权与完成/恢复回执），不纳入普通 SDK。

## 相关

- [模块独立部署与语言替换](./module-deployment)
- [仓库地图](./repository-map)
- [存储桶布局与前缀台账](../reference/storage-buckets)
- [同库事务数据接口](/api/guides/module-data)
- [连接器 API](/api/guides/storage-connections) · [空间素材协议](/api/guides/assets-spatial) · [媒体执行边界](/api/guides/assets-media)
