---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-26
---

# Workspace 私有运行与事务能力

本页描述 API 到 Workspace 领域 owner 的内部调用与同库事务契约（公开 REST 路由、DTO、权限与 SDK 不变）。

## 默认部署与旧拆分安装 {#workspace-deployment}

API 在同一进程内调用六组 Workspace owner，均借用调用方 `AsyncSession`，不启动独立 Workspace 容器，也不配置单独的 URL、专职 DSN 或 HTTP bearer。普通 API 通过 `DATABASE_URL` 使用应用角色与[固定 SQL 能力](#普通消费者的-sql-凭据边界)；成员与负责人转移受 `WORKSPACE_MEMBERSHIP_TIMEOUT_SECONDS`（默认 30s）约束。

| API 入口（`apps/api/app/services/`） | Workspace owner | 事务边界 |
| --- | --- | --- |
| `workspace_membership.py` | `MembershipManager` | 职责交接、成员写入、Audit 与回执同事务 |
| `workspace_owner_transfer.py` | `OwnerTransferManager` | 账号 / 项目锁及原提交前 / 后投影 |
| `workspace_configuration.py` | `ConfigurationManager` | 配置、类别改名与指南沿用原事务 |
| `workspace_template_query.py` | `TemplateQueryManager` | 原 autoflush 与回执绑定提交后投影 |
| `workspace_project_query.py` | `ProjectQueryManager` | 权限读取阶段、缓存与响应投影 |
| `workspace_directory_query.py` | `DirectoryQueryManager` | 成员 / 提及可见性与调用方快照 |

- **跨 owner 依赖**：后端探测走 [Inference 认证探测](/api/guides/inference-runtime#workspace-的后端能力探测)；资料显示走 [Identity UserBrief](/api/guides/identity-runtime#identity-user-briefs)，沿用 API 既有装配。
- **旧拆分安装警告**：仍将六组操作发往独立服务或专用 DSN 的旧安装，**禁止带着旧选择器 / Compose 叠加滚动升级**，须按[升级指南](/ops/upgrade-guide#workspace-split-upgrade)安排维护窗口，切勿把专用 / owner / 迁移 DSN 抄入 `DATABASE_URL`。历史验收索引见[模块台账](/dev/concepts/module-deployment#workspace-组合运行与恢复验收)。

## 成员、负责人转移与配置命令

- **成员生命周期**（`aap-workspace-membership/v1`：`add_member / preview_role_change / change_role / remove_member`）：
  - 单事务依次执行 `prepare_membership_command(jsonb)` → portable policy → `apply_membership_command(jsonb)`，锁序保持目标账号 → Project → membership → Labeling（NOWAIT），apply 同事务完成 Labeling 交接、成员写入、审计与不可变回执。
  - `change_role` 的 `preview_token` 与 `reason` 经 `json-string-ascii/v1` 传输（NUL 过期快照仍先 `409`）。preview digest 固定 `sha256(json.dumps(snapshot, sort_keys=True, default=str).encode())`；历史 `contributor_evidence` 严格区分 `NULL`（未知）与 `[]`。
  - 独立对照角色 `yoao_workspace_membership_client` 仅持 `yoao_workspace_membership_v1` 3 函数；来自迁移 `bo0467` 之前的旧库须排空旧 `workspace_membership_client`。见 [ADR-0133](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0133-workspace-membership-lifecycle-owner.md)。
- **项目负责人转移**（`aap-workspace-owner-transfer/v1`）：
  - 仅 super-admin；锁序：按 UUID 锁 actor 与接收人 → 检查接收人启用 → `Project FOR UPDATE NOWAIT` → 检查目标 `project_admin`。同 owner 不 UPDATE（保留 `updated_at`），不写额外审计或 membership；成功回执同事务提交，重放仅复核当前 super-admin 与项目存在。对照角色 `yoao_workspace_owner_transfer_client` 仅持 2 函数。见 [ADR-0134](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0134-workspace-project-owner-transfer.md)。
- **项目 / 模板配置与类别重命名**（`aap-workspace-configuration/v1`）：
  - 覆盖项目创建 / 更新、模板创建 / 更新 / 删除 / 复制（不可变成功回执）与 `rename_project_class`（先调 Labeling 改标注类名再写项目绑定；同名 no-op 不落回执，提交后读投影）。超时与窗口沿用 `ML_HEALTH_TIMEOUT`、`VIDEO_SEGMENT_SIZE_FRAMES`、`VIDEO_TRACKER_WINDOW_SIZE_FRAMES`、`VIDEO_TRACKER_SAM3_WINDOW_SIZE_FRAMES`。
  - 预标注保存流水线由共享 `yoao-inference-contract` 校验规范化（`preannotate.schema.json`，依赖深度 ≤3 层）。见 [ADR-0136](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0136-workspace-configuration-command-owner.md) 与 [ADR-0143](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0143-workspace-project-class-rename-owner.md)。

## 查询 owner（模板、项目与目录）

- **模板查询**（`aap-workspace-template-query/v1`）：列表、详情与配置提交后投影（绑定成功配置回执，不重验可见性，借用调用方事务与 autoflush）。见 [ADR-0137](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0137-workspace-template-query-owner.md)。
- **项目查询**（`aap-workspace-project-query/v1`）：列表、分页、详情、统计、就绪度、`get_project_access`（两轮读取，第二轮自当前账号起查项目与成员）、`require_project_manager`（单轮检查，供类别 / 属性统计接 [Labeling 运行协议](labeling-runtime)）。仅需显示资料时调 Identity Briefs。见 [ADR-0139](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0139-workspace-project-query-owner.md) 与 [ADR-0141](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0141-workspace-project-access-query.md)。

### 项目成员与提及候选

`GET /api/v1/projects/{project_id}/members` 与 `/mention-candidates` 使用 `aap-workspace-directory-query/v1`：
- 成员按 `assigned_at DESC` 读取后批量调 Identity Briefs（空集不查，缺失省略）。
- 提及候选按 **负责人 → 启用超管 → 成员** 三组顺序去重（成员组不过滤停用账号），仅消费 Identity 窄账号事实，不调 Briefs。对照角色 `yoao_workspace_directory_query_client` 仅持 2 函数。见 [ADR-0140](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0140-workspace-directory-query-owner.md)。

## 同事务运维、种子与门控测试能力

所有能力均借用调用方 SQL 事务，不提供独立 HTTP 端点或用户授权，普通 32 函数最小消费者不获得这些运维能力：

- **运维导入与质量配置**（`aap-workspace-project-maintenance/v1`，`workspace-grants.sql -v grant_project_maintenance=1`）：`read_import_project(text)`、`create_import_project(uuid,text,text,uuid,jsonb)`（按 display ID 复用，不分配普通序号）、`write_point_cloud_quality_config(uuid,jsonb)`（`Project FOR UPDATE` 下写入配置与时间戳，相同 JSONB 不推进时间）。见 [ADR-0164](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0164-workspace-transactional-project-maintenance.md)。
- **开发种子**（`workspace-grants.sql -v grant_seed_operator=1`）：
  - 点云种子（`aap-workspace-seed-project/v1`）：`create_point_cloud_seed_project`、`write_nuscenes_seed_defaults`（`seed_pointcloud.py`）。
  - 演示成员（`aap-workspace-seed-members/v1`）：`write_seed_members(jsonb)`（`seed.py`，保留 `version`/`weekly_target`/`assigned_at`）。
- **规模种子**（`aap-workspace-scale-seed/v1`，同样仅 `_test`/`_e2e` + E2E 开关，强制唯一 `--run-id` 登记私有清单）：`create_scale_seed_project`、`ensure_scale_seed_member`、`guard_scale_seed_cleanup`、`delete_scale_seed_projects` 及 `yoao_assets_v1.guard_scale_seed_dataset_cleanup(uuid,boolean)`（清理前核对 Learning / 视频退役 / Assets 来源引用）。

### 媒体种子 {#媒体及截图种子}

`create_media_seed_project`（`coco8/video/ocr/large_image`）、`write_seed_project_projection`、`pin_seed_member_assignment` 均借用调用方事务，使用 `grant_seed_operator` 授权（录制与 OCR 专用 CLI 已退役，见[模块台账](/dev/concepts/module-deployment#workspace-媒体及截图种子)）。

### 门控 E2E 夹具

`yoao_workspace_fixture_v1`（`aap-workspace-e2e-fixtures/v1`，仅 `_test`/`_e2e` 库 + 非 production + `E2E_SEED_ENABLED=true`，授权追加 `grant_seed_operator` 与 `grant_e2e_fixture`）：提供 `create_project`、`create_templates`、`guard_project_cleanup`（清理前检查真实视频退役状态与 Jobs，未退役 / 忙锁返回 `409`）、`delete_projects`、`delete_templates` 与只读 `templates(id,display_id)`。

## 权限快照、项目锁与事实关系

- **锁定 / 无锁 / 独占 / 业务项目快照**（均借用调用方事务并保持原缓存与 autoflush，无新增连接或角色）：
  - 锁定权限写入：`yoao_workspace_v1.project_access_step(uuid,uuid,text)`（Project KEY SHARE + 成员 SHARE，[ADR-0166](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0166-workspace-locked-authority-snapshots.md)）。
  - 无锁权限读取：`read_project_row` + Project Query `get_row`/`access_member_rows`（[ADR-0167](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0167-workspace-unlocked-authority-snapshots.md)）。
  - 独占 Project 快照：`lock_project_row(uuid,boolean)`（`aap-workspace-project-lock/v1`，供孤儿标注清理 NOWAIT 与点云评估晋升等待锁，[ADR-0168](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0168-workspace-exclusive-project-snapshots.md)）。
  - Task / Training 与无 actor 普通读取：`read_project_row(uuid)` 与引用锁（含 NOWAIT companion，[ADR-0169](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0169-workspace-task-training-project-snapshots.md)、[ADR-0171](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0171-workspace-actorless-business-snapshots.md)）；单成员 / 批量分派成员锁（账号 → 项目 → 成员，[ADR-0170](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0170-workspace-transactional-member-locks.md)）。

### 排序项目集合锁与计数投影

- 批次决策调用 `yoao_workspace_v1.lock_project_references_for_update(uuid[])`（去重排序、NOWAIT 忙映射 `409`）。
- Labeling 重算在 UoW flush 内调用 `yoao_labeling_v1.write_project_counter_projection(uuid,jsonb)`（仅写变化的四项计数、`batch_summary` 与 `updated_at`，缺行或畸形回复在 UoW 内抛错回滚，[ADR-0172](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0172-project-set-locks-and-labeling-counters.md)）。
- 撤回 / 重开 / 审核原子增减调用 `yoao_labeling_v1.{decrement_project_review_count,decrement_project_completed_count,record_project_review_approval}(uuid)`（[ADR-0176](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0176-labeling-lifecycle-counter-deltas.md)）。

### 项目范围、看板与列表读取

`yoao_workspace_v1.actor_project_memberships(uuid)` 返回 actor 的 `project_id` 与原始 `member_role`（无日期解码、无锁、不授权）；审核 / 标注看板、异步作业列表与通知在原 SQL 中将其与 Identity 资料关系及 `project_search_scope` 组合，保留计数、分页与导出职责。见 [ADR-0173](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0173-workspace-actor-scope-relations.md)。

### 非锁定成员集合与名册

`yoao_workspace_v1.project_member_facts` 公开成员 9 个原生列（`id/project_id/user_id/role/assigned_by/assigned_at/version/updated_at/weekly_target`，仅 SELECT），已接入通知接收人、绩效名册、管理看板、批次相关成员判断与评论提及查询，各消费者保留各自过滤与团队分母规则。见 [ADR-0174](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0174-workspace-nonlocking-member-facts.md)。

### 项目集合、投影与元数据

`yoao_workspace_v1.project_facts` 公开 Workspace 38 个原生 Project 字段，主键联接 `yoao_labeling_v1.project_catalog_counters` 保留 43 列 ORM 映射，已接入管理总览、预标 / 视频列表、训练分页、审计范围、通知、导出元数据与点云过期读取。见 [ADR-0175](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0175-workspace-project-fact-relations.md)。

## 项目删除与数据集解绑的调用方事务

### 项目删除的调用方事务

`DELETE /projects/{project_id}`（项目管理者，`204`/`404`，无公开幂等头）在 API flush 后于同一事务调用 `yoao_workspace_v1.delete_project(operation_id, actor_id, project_id, audit_context)`（独立客户端 `yoao_workspace_project_deletion_client`、`aap-project-delete/v1`）：

1. 锁定活跃账号，按 `operation_id` 与项目串行化，校验管理权并 `Project FOR UPDATE NOWAIT`（争用返回 `project_busy`）。
2. Learning 检查主动学习 / 训练 / 模型 / 评估 / 策略 / 数据版本保留引用；Labeling 检查[视频退役围栏](./module-data#视频退役与删除围栏)（违例返回 `409`）。
3. 各 owner 同事务清理数据，Workspace 退役上传记录、清成员与模板引用并删项目，Audit 写 `project.delete`，保存无 Project 外键的冻结回执。源对象与导出文件不在该事务物理删除；Jobs 与通知保留[原项目范围](./module-data#jobs-保留的项目范围)。见 [ADR-0165](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0165-workspace-caller-transaction-project-deletion.md)。

**数据集解绑**：API 与 `DatasetUnlinkPostgresData(connection)`（`yoao_workspace_dataset_unlink_client`，不可 `READ ONLY`）共用 `preview_dataset_unlink` / `unlink_dataset`，完整锁序与 outbox 语义见[数据能力协议](./module-data#workspace-数据集解绑与清理回执)与 [ADR-0177](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0177-workspace-caller-transaction-dataset-unlink.md)。

## 普通消费者的 SQL 凭据边界

- **显式最小消费者**：使用既有 32 项固定函数 + 2 张事实视图（`project_facts`、`project_member_facts`；计数读 Labeling 公开关系）。在 owner 与兼容授权后运行 `infra/docker/workspace-grants.sql -v grant_consumer=1`，撤销项目 / 成员 / 模板 / 回执私表与列权限、序列、schema CREATE 与内部 helper，拒绝角色继承或 PUBLIC 旁路（失败整份回滚）。每次迁移或重跑宽授权后须重新执行。见 [ADR-0179](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0179-workspace-consumer-credential-closure.md)。
- **默认内嵌运行**：LAN 与 worktree 共用 Workspace 私有存储 ACL，移除私表 / 列 / 回执 / 序列权限并清宽默认授权，仅留两张公开事实视图（测试库含模板夹具视图）；共享开发账号保留固定运维 / 种子函数与测试库夹具能力。状态见[模块台账](/dev/concepts/module-deployment#workspace-default-private-storage)。
