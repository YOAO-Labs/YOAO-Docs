---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-22
---

# 同库事务数据接口

本页描述可信后端进程在调用方外层 PostgreSQL 事务内使用的版本化 SQL 数据能力（非终端用户 REST API）。调用方仍负责 HTTP 认证、API key scope（如 `datasets:read`/`datasets:write`）与用例准入；SQL 函数不自行提交或回滚，也不接收 Python Session / ORM / 任意 SQL。

- 冻结合同位于 `apps/api/alembic/sql/0190*` 及各领域 `*.contracts.json`，角色顺序与参数以 `infra/docker/module-data-grants.sql` 及[升级门禁](/ops/upgrade-guide#split-topology-upgrade)为准，定向复验见[模块边界定向验收](/dev/testing#module-boundary-acceptance)，数据所有权见 [ADR-0092](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0092-transactional-module-data-capabilities.md)。
- 通用错误语义：`22023/invalid_request`（空或非法参数）、`22023/operation_conflict`（同操作 UUID 复用于不同规范请求）、`55000/operation_incomplete`（未完成回执阻断写入）；锁 / 序列化争用（`55P03`/`40001`/`40P01`）由调用方完整回滚后按原 `operation_id` 重试。

## 追加任务（`aap-task-append/v1`）

| 操作 | 输入 | 行为 |
| --- | --- | --- |
| `yoao_workspace_v1.lock_project_reference` | project UUID | 返回当前 UUID 或 null，持引用锁 |
| `yoao_assets_v1.lock_dataset_reference` | dataset UUID | 持父行锁 |
| `yoao_assets_v1.lock_current_association` | dataset、project UUID | 锁定父行、项目引用与关联 |
| `yoao_assets_v1.lock_append_sources` | dataset UUID、item UUID[] | 返回关联与素材最小 JSON 快照（供 Labeling owner 使用） |
| `yoao_labeling_v1.append_dataset_items` | dataset UUID、item UUID[]、operation UUID | 创建缺失 Task，同事务更新计数并保存冻结回执（`0191_task_append.schema.json`） |

```sql
BEGIN;
SELECT yoao_labeling_v1.append_dataset_items(
    '11111111-1111-1111-1111-111111111111'::uuid,
    ARRAY['22222222-2222-2222-2222-222222222222'::uuid],
    '33333333-3333-3333-3333-333333333333'::uuid
);
COMMIT;
```

重排或重复 item UUID 不改变规范请求；回执冻结 `operation_id / dataset_id / created / project_totals / associations`，重放返回原结果且不得用历史总数覆盖当前投影。验收使用 `READ COMMITTED`。

## Workspace 与 Labeling 跨 owner 读写能力

- **项目访问锁定事实**：`yoao_workspace_v1.project_access_step(actor_id, project_id, phase)`（`phase`: `lock_actor_share` → `lock_project_key_share` → `lock_member_share`）依次取账号 SHARE → 项目 KEY SHARE → 成员 SHARE，争用保留 `55P03/40001/40P01` 与 `account/project/membership busy` HINT。详见 [ADR-0145](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0145-workspace-project-access-facts.md)。
- **项目集合锁与计数持久化**：有序 NOWAIT 集合锁与五项计数投影补丁见 [Workspace 运行指南](./workspace-runtime#排序项目集合锁与计数投影)（[ADR-0172](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0172-project-set-locks-and-labeling-counters.md)）。生命周期原子增减由 `yoao_labeling_v1` 提供三项无任意补丁函数：`decrement_project_review_count(uuid)`、`decrement_project_completed_count(uuid)`、`record_project_review_approval(uuid)`（[ADR-0176](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0176-labeling-lifecycle-counter-deltas.md)）。
- **只读事实关系**（仅 SELECT，PUBLIC 无权）：
  - `yoao_workspace_v1.actor_project_memberships(uuid)`（STABLE/STRICT，返回 `project_id` 与原始职责，[ADR-0173](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0173-workspace-actor-scope-relations.md)）。
  - `yoao_workspace_v1.project_member_facts`（安全屏障视图，9 原生列，[ADR-0174](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0174-workspace-nonlocking-member-facts.md)）。
  - `yoao_workspace_v1.project_facts`（38 原生列，与 `yoao_labeling_v1.project_catalog_counters` 主键联接保持 43 列布局，见[项目集合](./workspace-runtime#项目集合、投影与元数据)）。
- **Inference / 删除依赖**：
  - `yoao_workspace_v1.clear_primary_backend_bindings(pool_id)` 清空指向服务池的主绑定（[ADR-0147](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0147-inference-pool-policy-and-workspace-bindings.md)）。
  - `yoao_learning_v1.registry_evaluation_reference_exists(registry_id)` 与 `yoao_jobs_v1.count_running_registry_predictions(registry_id)` 供注册实例删除按 Learning → Jobs 顺序检查（[ADR-0148](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0148-inference-backend-transport-and-deletion-dependencies.md)）。
  - `yoao_inference_v1.workspace_configuration_backend(registry_id)` 返回加密 `probe_subject`（绑定当前库、registry 与进行中事务），由 Inference `open_backend_probe_subject(text,uuid)` 开封（详见 [Inference 运行配置](/api/guides/inference-runtime#workspace-的后端能力探测)）。

## 初始关联与分块建题

合同位于 `0192_creation_authority`、`0193_task_creation_jobs`、`0194_task_creation` schema（失败返回稳定 `error.code`，调用方回滚事务）：

| 所有者 | 公开操作 | 职责 |
| --- | --- | --- |
| Identity | `yoao_identity_v1.lock_active_actor` | 锁定当前活跃身份（供 Workspace owner 组合） |
| Workspace | `yoao_workspace_v1.lock_project_manager` | 锁定管理权与媒体 / scene 配置 |
| Assets | `yoao_assets_v1.{associate_project,lock_task_creation_items}` | 关联项目 / 为 Labeling owner 锁定素材快照 |
| Jobs | `yoao_jobs_v1.{create,find,claim,finish,fail,cancel}_task_creation_job` | 版本化建题作业生命周期（`job_id = operation_id`） |
| Labeling | `yoao_labeling_v1.{accept,prepare,read,advance}_dataset_task_creation` | 持久许可（`mode=generic\|pointcloud`，chunk 1–5000）、冻结计划与按游标分块建题 |

- 受理顺序：**关联 → 可选建题作业 → accept**，同一事务提交后派发；已接受操作在发起者后续停用或降权后仍继续执行，但解绑、重建关联或显式取消阻断后续块（[ADR-0093](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0093-durable-task-creation-authority.md)）。
- 同步关联复用关联 UUID 作 `operation_id`；未版本化旧作业以 `legacy_job_scope` 拒绝，切换前须排空。

## 项目删除与 Jobs 保留范围

项目删除事务协调见[项目删除的调用方事务](./workspace-runtime#项目删除的调用方事务)。

### Jobs 保留的项目范围

Migration 0200 在 `async_jobs` 保存不可重绑、无 Project 外键的 `retained_project_id`：项目删除后作业与通知仍沿原项目范围授权，不得转为全局作业或重绑其他项目；版本化 `create_tasks` 作业缺失或范围不符时以 `job_scope_mismatch` 终态失败。

## 视频退役与删除围栏

项目删除与数据集解绑遇未退役视频执行返回 HTTP `409`：

```json
{
  "detail": {
    "code": "video_execution_not_retired",
    "message": "存在尚未退役的视频执行，请先取消并完成退役后重试"
  }
}
```

- 判据为当前 run 匹配的 Jobs journal 退役证明（业务终态不代表物理退役完成；证明成立后即使 lease 未到期也可删除）。从未启动且无账本的 Job 由 Jobs 同事务写入私有未启动证明放行，降级遇该证明返回 `55000`。
- 锁序：Labeling 锁批次 / Task / Annotation / sidecar → Jobs 按 UUID 批量锁 Job / execution / journal。详见 [ADR-0178](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0178-video-retirement-deletion-fences.md)。

## Workspace 数据集解绑与清理回执

`DELETE /datasets/{dataset_id}/link/{project_id}` 返回 `200`（`deleted_tasks / deleted_annotations / deleted_batches / deleted_batch_ids / soft`），支持可选 UUID `Idempotency-Key`。

- 原生函数：`yoao_workspace_v1.preview_dataset_unlink(actor_id, dataset_id, project_id)` 与 `unlink_dataset(operation_id, actor_id, dataset_id, project_id, cleanup_bucket, audit_context)`（不可在 `READ ONLY` 事务中调用）。独立客户端 `yoao_workspace_dataset_unlink_client` 由 `workspace-grants.sql -v grant_dataset_unlink=1` 授权。
- 来源优先 `Task.dataset_item_id`，无直接来源的旧点云 Task 回退 `TaskDatasetItemLink(role='primary_lidar')`。
- 锁序：活跃身份 → operation ID → Dataset → 项目管理权与 `Project FOR UPDATE NOWAIT` → 原关联代次 → Labeling 批次 → Task。检查 Learning 主动学习引用（`active_learning_reference`）与 Labeling 反馈 / 外部标注引用（`task_feedback_retained`、`annotation_reference_retained`、`source_in_use`），通过后同事务解除 Diagnostics 报告引用、写 Assets 金字塔精确清理 outbox、取消匹配建题作业、删除 Task 关联实体并重算投影、移除关联、写 `dataset.unlink` 审计与冻结回执。
- 物理清理不在事务内做 S3/broker I/O，由独立 `apps/assets-cleanup` 进程轮询 outbox（详见[独立派生清理](#独立派生清理)）。详见 [ADR-0177](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0177-workspace-caller-transaction-dataset-unlink.md)。

## Assets 来源写入、删除、上传与清理

### 来源投影与来源删除

- `read_dataset_source_authority(dataset_id, lock)`：返回创建者、归档时间、生命周期修订与来源保护状态；`lock=true` 持 `FOR NO KEY UPDATE` 至提交 / 回滚。
- `delete_dataset` / `delete_dataset_item`（`aap-dataset-source-delete/v1`，`0209_dataset_source_deletion.schema.json`）：要求活跃素材库管理员，按身份 → Dataset 排他锁 → Scene / Item / association / intent 加锁，检查 Learning、Labeling 与活动导入保护（冲突返回 `409 source_in_use / active_learning_reference / creation_in_progress / source_busy`）。原始源字节始终保留，仅 item-owned 金字塔入 outbox；REST 保持 `204` + 可选 `Idempotency-Key`。

### 暂存上传、旧条目完成与同步入库

- **暂存上传**（`aap-dataset-upload/v1`）：`reserve_dataset_upload` 预留 Item UUID（文件名 ≤500 字符 / 897 UTF-8 字节，拒绝对路径 / `..` / 反斜杠 / 控制字符）并仅向 import 桶 `dataset-uploads/{item}/source` 签 PUT；`lock_dataset_upload` 生成冻结 `publication` 路径 `dataset-sources/{dataset}/{item}/{publication}/{file_name}`；`IfMatch` / `CopySourceIfMatch` 条件拷贝后经 `complete_dataset_upload` 原子登记并调用 Labeling append（缺失用 `discard_dataset_upload` 废弃）。
- **旧上传条目**：无 intent 的旧 Item 经 `lock_legacy_dataset_upload` / `complete_legacy_dataset_upload` 核验既有路径后登记元数据并落 `dataset_legacy_upload_operations` 回执（`0213_assets_source_runtime.schema.json`）。
- **同步 ZIP 与对象桶扫描**（`0419_dataset_ingest_authority.schema.json`）：6 项能力 `begin_dataset_ingest`、`{prepare,stage,complete}_dataset_ingest_batch`、`read_dataset_ingest_layout`、`finish_dataset_ingest`（属 Source LOGIN 42 项能力；`{claim,complete}_dataset_source_ingest_delivery` 仅授 API maintenance relay）。ZIP 先完成全部物理对象写入不可变 `publication` 路径，再整批封存并在单事务内提交 Item / 计数 / Labeling append / Scene 布局 / 媒体派发意图；单块 ≤200 项，布局分页 ≤500 项。

<span id="独立派生清理" aria-hidden="true"></span>

### 独立派生清理与目录 / 空间素材

- **独立派生清理**：`pending_storage_deletions_v2(bucket, after_created_at, after_operation, after_asset, limit)`（1–1000，须过 `not_before` 租约截止）+ `complete_storage_deletion(operation, asset)`；独立 `apps/assets-cleanup` 仅持单桶 `image-pyramids/*` 的 `ListBucket/DeleteObject`。见[图片金字塔运行手册](/ops/runbooks/image-pyramid)与 [ADR-0096](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0096-assets-source-deletion-and-cleanup.md)。
- **目录、连接器与空间素材**：
  - `list_dataset_projects` / `list_project_datasets`（`aap-assets-associations/v1`）在单条 STABLE SELECT MVCC 快照内跨 owner 聚合。Catalog LOGIN 含 29 项、Source LOGIN 含 42 项（含 9 项存储连接器能力与 20 项空间素材能力，详见[独立素材目录](./assets-catalog)与[空间素材协议](./assets-spatial)）。

## 可信导入器数据集与素材登记

本地图片与 nuScenes 导入器通过 `AssetsOperatorGateway` 使用 `aap-assets-operator/v1` 专用角色 `yoao_asset_operator_client`（授权：`assets-grants.sql -v grant_operator=1`；另持 Identity `read_first_seed_account()`）：

| 原生能力 | 签名 | 用途 |
| --- | --- | --- |
| `create_operator_image_dataset` | `(uuid, uuid, text, text)` | 幂等创建图片 Dataset |
| `ensure_operator_nuscenes_dataset` | `(uuid, uuid, jsonb)` | 保留既有名称 / 类型 / 创建者并返回 nuScenes 事实 |
| `append_operator_items` / `patch_operator_items` | `(uuid, uuid, jsonb)` | 批量追加或按不透明来源快照 CAS 更新（≤500 项，请求 ≤8 MiB） |
| `recount_operator_items` / `read_operator_items` | `(uuid, uuid)` / `(uuid, uuid, integer)` | 重算 `file_count` / 按 UUID 游标分页（≤500 项，响应 ≤16 MiB） |

首次导入前须以数据库 owner 与对象存储管理员身份运行 `python -m scripts.prepare_original_catalog`（显式传 `DATABASE_URL`、`MINIO_ENDPOINT`、`MINIO_USE_SSL`、`MINIO_DATASETS_BUCKET`、`MINIO_ACCESS_KEY`、`MINIO_SECRET_KEY`）准备目录绑定与版本化桶，导入进程不持管理员凭据。详见 [ADR-0104](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0104-operator-source-registration.md)。

## 持久连接器导入

协议 `aap-dataset-import/v1`（`0214_dataset_import.schema.json`）：
- 公开受理：`{prepare,accept,cancel}_dataset_import`；独立执行器仅持 7 项能力（claim / heartbeat / connection / manifest / next / complete-entry / finish），无法受理新导入或读取其他 owner 关系。
- 受理时校验活跃管理员与连接器权限并冻结加密凭据快照、预算与 ≤16 MiB 清单；执行按逐文件 SQL 围栏写入新 `publication` 路径，同事务提交 Item / Labeling append / Jobs 进度 / 媒体派发意图（`aap-dataset-import-delivery/v1`）。升级前须排空活动旧导入。详见 [ADR-0100](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0100-durable-connector-import.md)。

## 受理视频输入与帧计划

协议 `aap-assets-video-input-execution/v1`（`0225_video_inputs.schema.json`，24 项能力：工作流 1、Media control 9、视频 worker 9、Labeling 2、维护 1、Cleanup 2）。请求 ≤64 KiB、响应 ≤2 MiB、清单 / 时间页 ≤100 项；原视频与派生帧绑定对象版本与 SHA-256，无引用且作业终态后保留 30 天再按精确尝试前缀回收。详见 [ADR-0109](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0109-retained-video-inputs-and-frame-plans.md)。

## 普通批量结果检查点

协议 `aap-preannotation-results/v1`（`0231_preannotation_results.schema.json`，17 项能力，独立包 `apps/preannotation-results`）：
- `yoao_preannotation_result_client` 仅持 12 项 Jobs 能力与 5 项 Labeling 能力（无私表 / DDL / TEMP）；最终业务写入由 Labeling 调用方事务完成。
- Scope 绑定 Job / actor / project / 完整排队参数 SHA-256；每块解码 ≤512 KiB，原生请求 / 响应 ≤2 MiB。最终块提交后不得重置原始数据；写入、Meta、回执、成员结算与 `progress_pct` 同事务提交（`failed_prediction_ids` 摘要最多保留 100 项 + `failed_prediction_ids_truncated` 标记）。详见 [ADR-0113](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0113-durable-preannotation-results.md)。

## 失败预测重试

协议 `aap-prediction-retries/v1`（`0233_prediction_retries.schema.json`），通过 `PREANNOTATION_RESULTS_DATABASE_URL(_FILE)` 配置专用连接：
- Labeling 写入方：`admit_prediction_retry`（同事务建 Job / outbox）、`finish_prediction_retry_{write,failure}`（`abandon=true` 不扣次数）。
- Executor（`yoao-prediction-retries` CLI）：`read_prediction_retry`、`{claim,finish}_prediction_retry_delivery`。
- 成功结算同事务删原失败行与 Meta；运行中视频跟踪另用 `register_tracker_running_mask_root` 登记临时 Mask 根并在 writer 终结时交接。

## 视频执行窗口账本、最终写入与离线恢复

- **窗口账本**（`0282_video_execution_checkpoints.schema.json`、`aap-video-checkpoint-data/v1`）：`yoao_video_execution_client` 仅持 `yoao_jobs_v1.video_execution_step(text,text)` 与 `video_execution_checkpoint_step(text,text)`。窗口 payload ≤64 MiB（≤128 块 × 512 KiB），请求 / 响应 ≤2 MiB，元数据页 ≤100 窗；canonical window 不可覆盖，输入 pin 仅在实际 scope 退役后释放。Inference 私有状态端点 `POST /v1/routes/video-execution-status`。详见 [ADR-0158](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0158-video-window-journals-and-replay.md)。
- **视频 worker 最终写入**（`aap-labeling-video-writer/v1`）：`yoao_labeling_v1.video_writer_step(text,text)`（授权：`labeling-grants.sql -v grant_video_writer=1`）同事务绑定执行证明、Job 终态、候选、Mask 引用根与回执；私有 HTTP 提供 `POST /v1/labeling/video-writer/{execute,status}` 与 `GET /ready`（请求 ≤65 MiB，staged JSON ≤64 MiB）。owner 从 Jobs 账本重建 track 窗口结果（不信任 worker 重复提交列表）。详见 [Labeling 运行协议](/api/guides/labeling-runtime)与 [ADR-0159](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0159-independent-labeling-video-writer.md)。
- **离线恢复**（`0284_video_restore.schema.json`、`aap-video-restore/v1`）：`yoao_video_restore_operator_client` 仅持 `yoao_inference_routing_v1.video_restore_step(text,text)`（授权：`inference-grants.sql -v grant_video_restore=1`），由 Inference 通过 `yoao_jobs_v1.video_restore_authority` 协调权威轮换与目标 realm 不可变 scope 退休证明（8 张恢复表归 Native 持有，ORM 不得删除）。操作顺序见 [Inference 运行协议](/api/guides/inference-runtime#离线视频恢复-operator)与 [ADR-0160](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0160-coordinated-video-restore.md)。

## Identity、Audit 与 Jobs 辅助能力

- **Identity 已接受 API key 围栏**：`yoao_identity_v1.check_accepted_api_key(uuid,uuid,text[])`（`0285_identity_accepted_api_key.schema.json`）在账号 / 项目锁后等待 key SHARE 检查撤销、scope 与 `clock_timestamp()` 过期。详见 [ADR-0161](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0161-identity-current-authority-consumers.md)。
- **Audit 日聚合与 Jobs 通知范围**：`yoao_audit_v1.audit_daily_facts`（6 原生列）+ `refresh_audit_bi_mv()`；`yoao_jobs_v1.notification_scope_facts`（`id / kind / scope_project_id`，当前项目优先、保留项目回退）。见[模块台账](/dev/concepts/module-deployment#support-daily-and-jobs-facts)。
- **Jobs 测试夹具能力**（仅 `_test`/`_e2e` 库授权并在函数内复核）：
  - `yoao_jobs_v1.delete_fixture_project_jobs(uuid[])`（`aap-jobs-fixture-cleanup/v1`）：仅按 `project_id` 删除并执行 Workspace 清理守卫（项目忙 `55P03`，未退役 `23514`）。
  - `yoao_jobs_v1.set_filter_fixture_job_outcomes(uuid,uuid)`（`aap-jobs-filter-fixtures/v1`）：设置筛选夹具两条作业终态。
- **Jobs 动作幂等查找**（`aap-jobs-action-idempotency/v1`）：`lock_action_idempotency(text,uuid,uuid,text)`（`aap:data-manager` advisory 锁）与 `find_action_idempotent_jobs(text,uuid,uuid,text)`（15 列 + `FOR UPDATE`），供预标与所选任务导出共用。
- **Jobs 列表查询**（`aap-jobs-async-job-list-query/v1`）：`async_job_list_page(...)` 与 `async_job_list_total(...)`，独立 `yoao_jobs_list_query_client` 由 `jobs-grants.sql -v grant_list_query=1` 授权。

## Notifications 即时发布

独立 `yoao-notifications-publisher` 提供私网 `POST /v1/notifications/publish`（`aap-notifications-immediate-publication/v1`，冻结 Schema `apps/api/app/modules/notifications/publication.schema.json`，独立 service bearer 在读请求体前鉴权）：
- 请求恰好 4 字段：`schema`、`user_id`（owner 生成 `notify:{UUID}`）、`message`（原通知事件或 `notifications.sync`）、`authorization`（sync 为 `null`，业务事件为 `{restricted, project_id, export_required, member, reviewer, owner, super_admin}`）。
- 响应 `{schema, published: boolean}`（策略拒绝 `200/false`，Redis 接受 `200/true`，非法 `400`，未认证 `401`，依赖失败 `503`，不重试 / 不回退本地）。
- 默认由 API 处理即时发布，`celery-beat` 每 10s 触发 `relay-notification-deliveries` 消费 durable outbox；可选 `NOTIFICATION_PUBLISH_{DATABASE,REDIS}_URL(_FILE)` 与 `NOTIFICATION_SUBSCRIBE_REDIS_URL(_FILE)`。
- 发布器使用 API 镜像。镜像内可直接运行 `yoao-notifications-publisher`，在源码工作树的 `apps/api` 目录运行 `uv run ./scripts/yoao-notifications-publisher`。
- 需要隔离 Redis 发布权的 LAN 生产环境在 `docker-compose.lan-prod.yml` 后叠加 `docker-compose.notifications-publisher.yml`，通过 `--env-file` 注入：

| 文件选择器 | 内容 |
| --- | --- |
| `NOTIFICATION_PUBLISH_DATABASE_URL_FILE` | `yoao_notification_publish_client` 3 函数 LOGIN DSN |
| `NOTIFICATION_PUBLISH_REDIS_URL_FILE` | 仅限 `notify:*` 发布的 Redis ACL DSN |
| `NOTIFICATION_SUBSCRIBE_REDIS_URL_FILE` | 仅限 `notify:*` 订阅的 Redis ACL DSN（供 API） |
| `NOTIFICATION_PUBLISH_API_TOKEN_FILE` | 独立私网发布 bearer |

切换 / 移除叠加层前均须先停旧消费者并重建 API / worker / Beat，不截断 outbox 也不保留已退役的 `identity-notification-publisher` / `NOTIFICATION_SOCKET_URL`。状态见[唯一台账](../../dev/concepts/module-deployment#notification-publication-owner)。
