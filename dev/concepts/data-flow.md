---
title: 数据流
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-26
---

# 数据流

本页汇总标注、AI 预标注、导出与格式导入、在线学习、实时通知、目录扫描引用及站点 Agent / 迁移读取的端到端数据流与代码落点。

## 标注一条任务的完整链路

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/annotation-task-flow.svg"
  alt="当前 React 工作台加载任务列表、申请与续期锁、分别读取媒体和预测、实时写标注、提交审核及条件 Mask 质检流程"
  caption="当前工作台完成一条标注任务的主链"
/>

React 工作台分页拉取 `/tasks` 在客户端选题（`/tasks/next` 为调度旁路），再单独申锁并经 `/api/v1/files/tasks/{id}/original-identity` 发起认证原件读取或原生视频短租约准备。标注在绘制时实时落库（首标推 `pending → in_progress`）；`submit` 仅推 `review`、释锁、回写批次与写审计，项目启用提交时 Mask QC 且含有效 Mask 才在提交后异步派发质检。

- 入口：`useWorkbenchShellModel.tsx` · `api/v1/tasks/{list,locks,annotations,lifecycle}.py` · `api/v1/originals.py` · `services/{scheduler,original_binary,task_lock,annotation,mask_qc/}.py` · `application/quality_execution.py`。

## AI 预标注

<ExcalidrawDiagram
  src="/diagrams/shared/ai/ai-preannotation-handoff.svg"
  alt="AI 预标注在 Web、FastAPI、Redis、Celery worker、服务池路由、物理 ML 实例、Postgres 与人工工作台之间的数据流"
  caption="AI 预标注数据流：派发边界、持久化作业、路由推理与人工接管"
/>

API 先提交 `pending` `AsyncJob(kind=batch_predict)` 再以同 UUID 派发 Celery；worker 逐题经 `RoutedMLBackendClient` 路由到服务池物理实例（拉取签名 URL 或多阶段 ROI crop），逐题提交 `Prediction`/`PredictionMeta` 或 `FailedPrediction`。

- 入口：`api/v1/projects.py:trigger_preannotation` · `services/ml_routing/client.py` · `workers/tasks.py:batch_predict` · `application/preannotation_execution.py` · `api/v1/ws.py`（见 [WS 协议](../reference/ws-protocol) 与 [Inference Protocol v2](/plugins/protocols/inference-v2)）。

## 数据导出与格式导入

<ExcalidrawDiagram
  src="/diagrams/shared/workflow/async-export-delivery.svg"
  alt="项目和批次导出从可选 Mask 预检、持久化派发、Worker 缓存与 Redis single-flight，到临时 ZIP、固定归属工件、有期限下载和失败保留的完整边界"
  caption="异步导出交付链：先提交作业与审计，再派发；缓存未命中时单飞构建可下载工件"
/>

- **导出（`api/v1/{projects,batches}.py`、`workers/export.py`、`services/exporting/`）**：VOC 单目标同步返 ZIP；其余目标先同事务写 `AsyncJob(kind=export)`、审计与派发 intent 再入队（返 `202`）。Worker 以 active 标注 `max(updated_at) + count`、范围、targets 与 adapter 版本拼 cache key：命中时核对 `ExportOutput` 并在原固定 `168h`（7 天）剩余窗口签发下载链接；未命中时用 Redis `SET NX EX 6h` 单飞构建（竞争失败每 `5s` 重试最多 `120` 次），写本地 tempfile → 持久化 `ExportOutput` pending 归属 → 在 durable permit 下上传回读 → 最终短锁复核权限/取消/维护代次并发布 `export.ready`（未知结果保留证据不猜删）。Mask preflight 为只读估算，不锁定后续快照。
- **格式导入（`mask_format_imports`）**：预签名上传至 import 桶 → 预检校验 SHA-256 与配额并写 `15m` receipt → 执行期复核全部 digest 后逐 task 独立事务写入（`result_json.items` 记 `committed/failed/skipped`，续跑仅跑未提交项），staged object 走 import 桶 `7d` 清理。

## 在线学习闭环

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/online-learning-loop.svg"
  alt="在线学习端到端闭环架构：从审核标注到数据版本快照、独立执行器训练、逐样本评估、模型注册发布、动态回流预标注，再到主动选样与自动触发策略"
  caption="在线学习端到端闭环数据流全景"
/>

单语句冻结审核标注 → Celery `export` 物化上传至 `training` 桶 → 独立 `apps/training-executor`（OS `flock` 独占 GPU）拉取训练并上报观测/脱敏日志 → 逐样本评估与谱系登记发布 → 推理插件 `/managed-models` 动态加载回流预标注 → 主动选样（难例 `max(1 - score)` + 随机探索）反哺新批次。详见[在线学习与训练体系](./training-datasets)。

## 实时通知

PostgreSQL 是持久化真值，Redis Pub/Sub 仅作在线刷新提示。`NotificationService.notify()` 先查偏好静音，再调用 `yoao_notifications_v1.append_notification(jsonb)`，默认 `defer_publish=True` 提交后尽力推 `notify:{user_id}`；白名单作业终态与自助注销同事务写持久 `notification_delivery_outbox`，由 publisher 提交后领取租约发布，WS 转发前重验权限并按终态 ID 去重。前端 `useNotificationSocket` 维护 `1s → 30s` 无限重连（`1008`/`4001` 刷新 token），收到消息后失效查询缓存并以 REST（含 `30s` 轮询）为准。

- 入口：`api/v1/ws.py:notifications_socket` · `services/{notification,async_job_notify}.py` · `hooks/useNotificationSocket.ts`。

## 目录扫描、站点 Agent 与迁移读取路由

- **目录来源链（`dataset_{scans,registration,source_changes,source_sync,source_revisions,content}.py`、`original_cache.py`）**：`DatasetSource`（`filesystem`/`s3`/`sftp`/`agent`）→ `DatasetScanRun`（`60s` 租约分块扫描）→ `DatasetRegistrationRun`（固定已接纳路径基线、全量读算 SHA 生成六类差异）→ 确认采纳建 `DatasetItem`/`DatasetAsset`/`DatasetReference`/`DatasetSourceRevision` → 读图时先取 Location Gate 许可，按需命中 `OriginalCacheEntry` 或回源严格校验（见[数据集、目录来源与增量同步](./dataset-sources-and-sync)）。
- **站点 Agent 出站链（`apps/storage-agent`、`api/v1/site_agent_transport.py`、`dataset_reference_replicas.py`）**：Agent 零入站端口，出站 HTTPS 长轮询 `/site-agents/commands/poll` → 本地 `openat2` + SHA 生成 `0600` `VerifiedStage` → `256 KiB` 分块传 `/chunks`（有界 Redis 中继）→ `/result` 提交关闭证据与业务 ACK；离线时可由显式 `DatasetReferenceReplica` 接管物理读取。
- **迁移封存读取链（`storage_migration_read_publications.py`、`original_read_plan.py`、`storage_migration_artifact_reads.py`）**：发布 `StorageMigrationReadPublication` 后，业务记录保持逻辑源 A 地址，由 `PhysicalReadPlan` 透明路由至目标 B 的已核验 `VersionId`/`ETag` 并登记 `migration_read_<pub>` 许可（见[对象存储迁移、站点 Agent 与容量观测](./storage-migration-and-ops)）。
