---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# Labeling 运行协议

Labeling 领域通过便携包与 `yoao_labeling_v1` / `yoao_labeling_class_query_v1` 固定 PostgreSQL 能力在**调用方同一连接与事务**内运行（不拆独立 HTTP 提交、不授底表/序列权）；当前模块采用边界见[唯一台账](/dev/concepts/module-deployment#剩余工作台账)。

## 核心 Native 命令分组

所有命令均由调用方先做 Identity/Workspace 实时权限核验，命令载荷不作授权凭据，独立可信账号按 `infra/docker/labeling-grants.sql` 对应分节授权：

| 能力域 | Native 入口与合同 | 授权分节与关键约束 |
| --- | --- | --- |
| 类别与属性用量 | `yoao_labeling_class_query_v1.{class_query_policy,class_counts,attribute_rows}` (`aap-labeling-class-query/v1`) | `grant_class_query`；两条顺序 SQL（含已取消与 AI 标注，缺权限返 `503`，不回退私表） |
| 独立任务上传 | `create_uploading_task(7 args)`、`publish_task_original` (`upload-tasks.schema.json`) | 旧 5 参函数已由 `bo0380` 移除；先验证封存原件再 CAS 绑定 `original_id` |
| 视频分段状态 | `video_segment_lifecycle_command(jsonb)` (`aap-labeling-video-control/v1`) | 准备不加未变行锁；租约先锁分段、提交同用调用方时钟 |
| 人工标注与轨迹统计 | `annotation_write_command`、`scene_track_domain_command`、`annotation_statistics_command` | `grant_annotation_writes`；业务拒绝抛 PG `P0001`（`aap_annotation_write_error`，`DETAIL` 含 JSON `status_code`/`detail`） |
| 批量编辑 / 视频框 / 批次控制 | `annotation_bulk_command`、`video_bbox_editing_command`、`batch_control_command` | `grant_editing` / `grant_batch_control`；清预测分两步停用 AI 标注与解绑父引用，保留 Mask 历史 |
| 预测 / 场景轨迹 / 跨帧写入 | `prediction_record_command`、`annotation_prediction_command`、`scene_track_command`、`cross_frame_write_command` | `grant_prediction` / `grant_scene_track_commands` / `grant_cross_frame`；无快照时 `execution_snapshot_id` 显式传 `null` |
| 草稿与孤儿清理 | `annotation_maintenance_command(jsonb)` (`aap-labeling-annotation-maintenance/v1`) | `grant_annotation_maintenance`；按批次→任务→标注序 NOWAIT 锁，冲突 `409` |
| 讨论 / Mask 编辑 / 场景读取 | 讨论/反馈 2 命令 + 4 只读投影；切片/Mask 编辑 3 命令；`scene_read_query` | `grant_discussion` / `grant_mask_edit` / `grant_scene_read` |
| 历史角色审计 & 筛选测试 | `yoao_labeling_audit_v1` 5 只读投影；`prepare_filtering_rendering(jsonb)` | `grant_role_audit`（`REPEATABLE READ, READ ONLY`）；筛选 helper 限 `_test`/`_e2e` 库 |

## 任务编辑锁与生命周期

封闭合同 `aap-labeling-task-locks/v1`（`task_edit_lock_command(jsonb)`）与 `aap-labeling-task-workflow/v1`（`task_workflow_command(jsonb)`），独立授权分节 `grant_task_control`：

- 编辑锁使用当前 `task-edit-lock:<task UUID>` advisory 域与批次有序 NOWAIT 围栏；历史 `aap:task-edit-lock:` 仅被切换围栏读取，无双锁或回退（切换步骤见[任务编辑锁域切换](/ops/runbooks/task-edit-lock-domain)）。
- 借用调用方连接与事务，API 按返回值同步 ORM 缓存；计数、Audit、QC 与通知保持原组合顺序。

## 视频 Worker 最终写入与本机组合拓扑

- **最终发布**：跟踪 runner 在自身 Session 调用 `video_writer_step(text,text)`，单事务提交 Job 终态、待审候选、Mask 根与回执（单命令 ≤ 65 MiB，候选 ≤ 64 MiB；独立验收分节 `grant_video_writer`）。已封存窗口是完成候选唯一来源（普通取消保留封存前缀，纠错取消清候选）；提交不确定时按固定 run 操作 ID 查回执不重跑模型。续租返 `job_not_active` 停续租但可做物理清理，Native 拒绝写入。备份恢复后由[离线视频恢复 operator](/api/guides/inference-runtime#离线视频恢复-operator)轮换执行权。
- **Mask 存储与回收**：类别查询与视频发布随原 API/worker 装配；独立 Mask 字节走 `docker-compose.assets-mask-content.yml`，历史 SHA 手动回收走 `docker-compose.labeling-mask-gc.yml`（见[Mask 回收运行说明](./mask-content#mask-gc-operator)）。
