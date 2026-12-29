---
title: Python SDK 参考
audience: [dev]
type: reference
status: beta
last_reviewed: 2026-12-29
---

# Python SDK 参考

包名 `yoao-sdk`，导入名 `yoao`（同步 `Client`，底层 httpx + Pydantic v2）。本包用于调用平台公开 API，与插件作者套件 [Plugin-SDK](/plugins/sdk/) 分离（边界见[核心模块边界与按需部署](/dev/concepts/module-deployment#api-sdk-and-plugin-sdk)）。

> **兼容范围**：仅保证 `Client`、公开资源命名空间与顶层导出的模型、异常及离线发现函数（`list_capabilities` / `describe_operation`）；内部传输层 `yoao._http` 不受兼容承诺。REST 清单当前已覆盖 **600** 项公开接口（**15** 项执行器内部训练协议排除，平台基线 `0.26.2`，实时状态以 `list_capabilities()` 为准）。

## Client 构造、版本与传输行为

```python
from yoao import Client, __platform_target_version__, __version__

with Client(base_url="http://localhost:8000", api_key="ak_...", timeout=30.0) as client:
    me = client.me()  # Me.role 为平台角色；项目职责查 projects.access() / members.list()
```

- **凭据回落顺序**（各自独立）：显式参数 → `YOAO_BASE_URL` / `YOAO_API_KEY` → `~/.config/yoao/config.toml`（旧 `AAP_*` 不自动读，迁移运行 `yoao migrate-config`）。缺 `base_url` 抛 `SDKError`；ID 参数均接受 `IdLike = str | UUID`。
- **认证与重试**：`Authorization: Bearer <api_key>`（接受 `ak_` 或 JWT）；仅普通 API **GET** 在 `429/502/503/504` 时指数退避重试（最多 3 次）；写请求与流式下载不自动重试；预签名上传/下载走无平台认证裸 client。

## 核心资源命名空间

精确参数与完整分域边界可离线调用 `describe_operation("namespace.method")` 或查看对应专题页。

| 命名空间 | 核心方法 | 关键行为与约束 |
| --- | --- | --- |
| `projects` | `list`/`query`/`create`/`get`/`update`/`delete`/`stats`/`access`/`readiness` | `create` 的 `template_id` 与 `source_project_id` 互斥；改 `guide_assets` 须带 `guide_assets_revision`（只能删减/重排，409 重读，见[指南图片合同](/api/guides/projects#标注指引图片)）；`access()` 返回解析后的 `ProjectAccess` |
| `datasets` | `list`/`create`/`get`/`update`/`delete`/`list_items`/`delete_item`/`list_projects`/`upload_files`/`upload_zip`/`get_backfill_media_status`/`link_project`/`preview_unlink`/`unlink_project`/`preview_lifecycle`/`set_lifecycle` | `list` 默认 `state="active"`；`upload_zip` ≤200MB/≤5000 文件；`update` 区分省略与显式 `None`；`get_backfill_media_status` 查询视频元数据回填持久化回执（`DatasetBackfillMediaStatusResult`）；`set_lifecycle` 须带 `preview_lifecycle` 返回的 5 分钟 `impact_token` 与 `expected_revision`；`unlink_project` 重放须复用调用方 `idempotency_key` |
| `tasks` | `list`/`get`/`next`/`submit`/`skip`/`withdraw`/`reopen`/`accept_rejection`/`claim_review`/`approve_review`/`reject_review` | `list` 游标翻页时 `total=None`；`next()` 无可领任务返回 `None` |
| `annotations` | `list`/`create`/`update`/`delete`/`bulk_update`/`import_file` | `bulk_update` 不支持修改 `geometry` |
| `batches` | `list`/`get`/`create`/`update`/`delete`/`transition`/`reject`/`reset`/`distribute`/`bulk_activate\|approve\|reject\|reassign`/`export`/`download_voc` | 批量方法不拆包、不自动重试，保留 `succeeded/skipped/failed`；`bulk_reassign` 显式 `None` 清除分配 |
| `members` | `list`/`add`/`preview_role_change`/`change_role`/`remove` | `change_role` 须带 `preview_role_change` 返回的 `expected_version`、`preview_token`、`reason`（409 重预检） |
| `predictions` | `import_file` | **`overwrite_existing` 默认 `False`**（比后端默认更保守，覆盖须显式传 `True`） |
| `jobs` | `list`/`get`/`cancel`/`retry_failed`/`wait` | `cancel` 为协作式软取消；`wait(timeout=600, poll_interval=2, on_progress=...)` 终态失败/取消抛 `JobFailedError(.job)`，超时抛 `JobTimeoutError` |
| `exports` | `create`/`wait`/`download`/`download_voc` | 视频 `scope` 与点云 `lidar` 须经 `ExportRequestBody` body 传递（禁入 query kwargs）；`download_voc` 为同步认证 POST 流式 ZIP，不可与异步 `create` 混用（见[范围导出与 VOC](./cookbook#_9-范围导出与同步-voc)） |
| `ml_backends` / `ml_registry` / `service_pools` | 项目启用与健康；全局 `inspect_connect`/`connect`/`disconnect`/`list`/`update`/`delete`/`check_health`/`unload`；服务池 CRUD、`drain/resume`、`preview/accept_capability_drift`、`topology`/`runtime_snapshot` | `MLBackend.id`（物理实例）与 `pool_id`（逻辑池）不可互换；旧手工 `ml_registry.create` 与 `project_ml.create_backend` 已移除，统一经 `connect` 或插件接入；`accept_capability_drift` 须显式传 `expected_fingerprint` |
| `dashboard` / `api_keys` | `admin`/`reviewer`/`annotator`/`people`/`me_performance`；`list`/`create`/`update`/`patch`/`rotate`/`revoke` | `people` 对 `project_admin` 必传 `project`；`ApiKeyCreated.plaintext` 一次性返回；`patch(expires_in_days=None)` 清有效期，`update(expires_in_days=None)` 保持不改 |
| `data_manager` / `task_views` | `schema`/`summary`/`matches`/`query_objects`/`query_tracks`/`assignment_preview\|apply`/`export_tasks`；视图 CRUD/`query`/`query_view` | 详见[Data Explorer 与保存视图](./data-explorer) |
| `notifications` / `feedbacks` / `pipelines` | 通知与偏好；反馈线程/回复/补丁/软删；编排 CRUD/`apply`/`preannotate` | 详见[通知、反馈与预标注](./workflows#阅读完整反馈线程并明确处理) · [编排与预标注](./workflows#保存编排与复制到目标项目) |
| `plugins` / `trainer_plugins` | 推理安装（`register_direct`/`probe`/`activate`/`disable`/`set_desired_state`/`quiesce`/`retire`/`cancel_prepared`/`publish_icon`/资产审批）；训练器（`list`/`get`/`list_trials`/`start_trial`/`get_trial`/`cancel_trial`/`retry_trial`/`enable`/`disable`/`retire`） | 训练器已移除手工 `register`/`qualify`，改由执行器试训（`TrainerTrialJob`）自动核验；`publish_icon` 清洗并发布受管插件图标 |
| 其余业务与运维命名空间 | `files`/`scenes`、`videos`/`task_videos`/`video_tracker`/`video_review`/`project_templates`/`storage`、`comments`/`annotation_history`/`bug_reports`/`mask_formats`/`mask_qc`/`point_cloud_quality`、`task_context`/`image_pyramids`/`cross_frame_jobs`/`task_locks`/`point_cloud`/`scene_tracks`/`annotation_operations`、`auth`/`account`/`avatars`/`users`/`groups`/`invitations`/`health`/`ml_capabilities`/`system_settings`/`audit_logs`/`storage_connections`/`admin_operations`/`ml_diagnostics`（含 `inference_readiness`/`reset_gpu_arbiter_ledger`，已移除 `runtime_hints`）/`project_ml`、`project_performance`/`search`/`guide_assets`/`failed_predictions`、`streams` | 分别详见对应分域指南 |

> **现有列表扩展筛选**：`projects.list`（`type_key`/`data_type`/`member_id`/`project_role`/`created_from`/`created_to`）、`datasets.list`（`has_scenes`）、`tasks.list`（`assignee_id`/`batch_id`/`unbatched`/`reject_reason_type`/`class_name`）、`annotations.list`（`video_segment_id`）、`jobs.list`（`search`）、`feedbacks.list`（`root_only`/`include_counts`，未传 `include_counts=True` 时 `total`/`status_counts` 为 `None` 而非 `0`）。

## 异常层级

```text
SDKError
├── APIStatusError (.status_code / .detail / .request_id / .retry_after)
│   ├── AuthenticationError (401)
│   ├── PermissionDeniedError (403)
│   ├── NotFoundError (404)
│   ├── ConflictError (409)
│   └── ValidationError (422)
├── JobFailedError (.job)
└── JobTimeoutError
```

`.retry_after` 仅作信息透传，**不代表写操作可自动重试**。

## 响应模型与前向兼容

- **响应模型**：`extra="allow"`，容忍服务端新增字段（未声明字段可用 `getattr(obj, "field", None)` 访问）。
- **纯游标分页模型**：全部 HTTP 分页列表统一使用 Keyset 游标协议（`limit`、`cursor`、可选 `include_total`），返回 `CursorPage` 及其子类（`items`、`next_cursor`、`has_more`、`total: int | None`）；已移除旧 `Page` 基类与 `offset`/`page`/`page_size`/`pages` 字段。携带 `cursor` 的深页默认跳过总数统计（`total=None`），需精确总数时传 `include_total=True`。
- **新写请求模型**：`extra="forbid"`，发送前即拒绝未知字段与非法数值（`NaN`/`Infinity`）。

## 在线学习命名空间

项目级方法位置参数依次为 `project_id`、资源 ID、写请求对象/下载路径；全局 `client.training` 无需 `project_id`（需平台管理角色）。完整示例见[Cookbook](./cookbook#_6-冻结数据并提交训练)。

| 命名空间 | 方法 |
| --- | --- |
| `client.training` | `catalog`, `projects`, `runs` |
| `client.task_datasets` | `list`, `unrecognized_versions` |
| `client.training_datasets` | `preflight`, `create`, `list`, `get`, `retry`, `download`, `delete`, `insights`, `classes`, `compare`, `samples`, `sample`, `download_media` |
| `client.training_runs` | `catalog`, `parameter_schema`, `initialization_source`, `preflight`, `create`, `list`, `get`, `events`, `evaluation`, `telemetry`, `logs`, `download_artifact`, `recovery`, `cancel`, `resume`, `delete` |
| `client.training_recipes` / `training_previews` | `list`, `create`, `get`, `revisions`, `create_revision`, `resolve`, `clone_candidate`, `archive` / `capabilities`, `create`, `get`, `download_image`, `cancel`, `delete` |
| `client.trained_models` / `model_releases` | `create`, `list`, `get`, `download`, `deploy`, `lineage`, `decisions`, `decide` / `list`, `create` |
| `client.learning_policies` / `sample_evaluations` | `get`, `save`, `check`, `disable`, `delete`, `triggers` / `qualification`, `create`, `list`, `get`, `compare`, `report`, `samples`, `source`, `download_image`, `cancel`, `retry`, `delete` |
| `client.training_studies` / `active_learning` | `preview`, `create`, `list`, `get`, `cancel` / `pool`, `preview`, `create`, `list`, `get`, `report`, `candidates`, `download_image`, `decisions`, `decide`, `feedback`, `create_feedback`, `cancel`, `retry` |

### 请求对象与冻结身份

- **身份区分**：公开训练任务仅 `detect` / `segment`（合格图片）；训练请求的 `dataset_id` 必为**冻结版本 UUID**，非上传数据集或任务版本流 ID。
- **预检与幂等**：`TrainingDatasetCreate` / `TrainingRunCreate` 须带回 `preflight_digest`；`TrainingStudyCreate` / `ActiveLearningRoundCreate` 须带回 `preview_digest`；调用方持久化 `request_id`（Study 用 `base.request_id`）用于不确定响应重放。`configuration` 与旧 `parameters` 互斥。
- **CAS 与状态保护**：策略写/停用带 `expected_revision`，配方修订/归档带 `expected_head_revision`，发布带 `expected_generation`（回退经 `model_releases.create(rollback_from_id=...)`）。`202` 仅表示受理，`cancelling`/`lost` 不代表释放资源；日志不能同时传 `after` 与 `before`。
- **权限与下载**：项目级需管理权 + `annotations:read` / `datasets:read`（写另需 `datasets:write`）。下载校验大小与 SHA-256 后原子替换，失败保留原目标；执行器内部协议不在公开 SDK 中。
