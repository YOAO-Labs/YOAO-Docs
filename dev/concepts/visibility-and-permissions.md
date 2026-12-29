---
title: 可见性与权限
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 可见性与权限

可见性按**项目层 → 批次层 → 任务层**三层叠加，代码真值位于 `apps/api/app/services/project_access.py`、`packages/server-core/src/yoao_server_core/workspace/access.py`、`app/deps.py`、`services/scheduler.py` 与 `api/v1/tasks/_shared.py`。

## 项目层

- `super_admin` 与合法项目 owner（活跃管理角色且 `project.owner_id == user.id`）越权可见；其余用户必须命中 `ProjectMember(project_id, user_id)`（真值 `deps.assert_project_visible()`）。
- **平台角色与项目角色分离**：
  - 平台角色 `PlatformRole`（`users.role`）：`super_admin` / `project_admin` / `employee` / `viewer`（历史 `annotator`/`reviewer` 仅用于迁移与历史读取，**永不**用于新授权）。
  - 项目角色 `ProjectRole`（`project_members.role`）：`annotator` / `reviewer` / `viewer`（同账号在不同项目独立生效）。
- **统一解析与事务锁序**：`resolve_project_access()`（值模型 `yoao_server_core.workspace.access.ProjectAccess`）输出固定能力集（`project.{read,manage}`、`member.{read,manage}`、`task.read`、`annotation.write`、`review.write`、`export.annotations`、`performance.read`），未知角色 fail closed。API Key scope 仅作附加交集（`*` 不授项目访问）。写路径经 `resolve_project_access(lock_membership=True)` / `lock_current_project_access()` 按**账号 → 项目 → 成员**加共享锁持有至提交；各命令处理器仅传认证后 `actor_id` UUID 并在写事务内锁后重读（请求认证缓存与 WebSocket 身份事实不替代写锁重读）。
- **纯函数真值（已加载行复用）**：`platform_role_is_manager(platform_role)` 与 `project_access.is_privileged_for_project(user, project)` 供 scheduler、worker 与聚合复用。
- **成员输出**：`ProjectMemberOut` 扁平输出 `role`（项目角色）与 `platform_role`；邀请字段 `project_member_role` 映射 `project_role`。
- **导出收紧**：全项目、批次、选定任务/Data Manager 导出及点云预检强制要求 `export.annotations`（仅项目 `reviewer` 与合法管理者，拒绝 `annotator`/`viewer`），贯穿创建、worker、缓存命中与结果交付。
- **审计与全局搜索隔离**：`project_admin` 查 `/api/v1/audit` 强制注入 `_managed_audit_scope`（仅所负责项目，归档/全量导出限 `super_admin`）；`/api/v1/search` 在 `LIMIT` 前前置联表 `task_visibility_clause`。
- **自审拦截与贡献者证据**：`tasks` 维护 `annotation_contributor_ids`（标注写操作同事务累积；`[]` 为已知为空，`NULL`/畸形为粘性未知）、`review_contributor_ids` 与 `review_submitter_id`。未知证据阻断审核写入（`409 review_contributors_unknown`，不按全局角色回退；处置见[角色迁移 runbook](/ops/runbooks/project-role-migration)）。

### 成员角色变更与交接

走「预检 → CAS 写入」两阶段：`POST /projects/{id}/members/{mid}/role/preview` 返回阻塞项、受影响资源快照与 `preview_token`；`PATCH .../role` 校验 `expected_version` + `preview_token` + 原因，在单事务锁内完成交接、释锁/认领与角色更新（陈旧版本/快照失效返 `409`）。

## 批次层与任务层

- **批次层（`scheduler.batch_visibility_clause()`）**：
  - `reviewer`：可见 `active` / `annotating` / `reviewing`；
  - `annotator`：可见 `active`/`annotating`（未分派或分派给自己）及 `rejected`（分派给自己）。
- **任务层（`scheduler.task_visibility_clause()`）**：
  - `Task.assignee_id` 非空优先于 `TaskBatch.annotator_id`（`assignee_is_override`/`reviewer_is_override` 区分显式覆盖与批次继承）；无 batch 任务仅对显式指派人或特权角色开放。
  - 有预留 `Task.reviewer_id`（或批次 `reviewer_id`）时其他 reviewer 不可领取；移除项目成员后旧任务指派立即失去授权（导出 worker、单题、工作流与作业均重查当前成员）。
- **操作权限 ≠ 可见性**：可见不代表可操作，且不绕过状态机与编辑锁。

## 项目作用域 ML、绩效与存储权限边界

- **项目 ML Backend（`/projects/{id}/ml-backends/*`）**：
  - 读/交互推理：`require_project_visible` + 项目已启用（带 `task_id` 必校验 `task.project_id == project_id`，跨项目 `404`）；
  - 管理/warmup/predict-test：`require_project_owner`；
  - 全局显存破坏操作（`reload`/`unload`）：仅 `require_roles(super_admin)`（防跨项目驱逐他项目权重）。
- **绩效与视频追踪范围收敛**：
  - `/projects/{id}/performance/*` 仅项目 owner / `super_admin`（普通成员用 `/me/performance`，见[项目成员绩效数据](./project-performance)）。
  - `GET /dashboard/admin/people`（`_resolve_people_scope`）对 `project_admin` 强制必填 `project` 且严格校验 `project.owner_id == current_user.id`（**不复用**会回退 `ProjectMember` 的 `assert_project_visible`，防 IDOR；缺 `project` 返 `403`，越权 `404`）。`GET /video-tracker-jobs` 同理对 `project_admin` 按 `owner_id` 求交。
- **数据集、存储位置与连接器**：
  - 目录数据集最小管理边界为 `Dataset.created_by`（`super_admin` 全部、`project_admin` 仅自建且叠加位置可见性，见[目录管理的最小授权](./dataset-sources-and-sync#目录管理的最小授权)）。
  - 位置注册/修改/额度/维护 Gate/站点 Agent 仅 `super_admin`；`project_admin` 按 `global`/`use_user_ids` 使用位置（撤回位置使用权不剥夺既有任务读图，停来源或停 Gate 才阻断）。
  - `GET /storage-connections` 限 `super_admin` 与 `project_admin`（API Key 需 `datasets:read`，降级为 `employee` 立即失权）。
  - 数据集归档递增 `lifecycle_revision` 阻断新写入/扫描/训练选样，不阻断既有任务读图与个人视图。

- **任务视图与受限角色边界**：普通应用登录角色禁止直接读取或删除 `project_task_views` 底层表，须经 `insights` 授权能力与项目访问校验访问。
- **个人版会话引导与安全边界（`YOAO_EDITION=personal`）**：
  - 仅在 `yoao_edition == "personal"` 且 `yoao_runtime` 为 `host`/`desktop` 时启用一次性本地会话交换（`POST /api/v1/auth/local-session/exchange`，严禁在 URL query 参数传递 `bootstrap_token`/`token`，违者返回 `bootstrap_token_in_url_forbidden`）。
  - 个人版或桌面运行态强制执行严格 `Origin`/`Host` 校验，并通过 `app/assembly/builders.py::is_team_edition(settings)` 裁剪团队专属路由与定时任务。
  - 个人版下兼容推理插件默认按需对新旧项目可用，但显式项目停用（`enabled=false`）仍优先覆盖。

## 关键注意点

- 勿把 `task lock` 当权限系统；勿读账号全局 `role` 做新项目授权；改导出/自审/异步/WS 边界时同步覆盖创建、worker、缓存命中与结果交付四时点。

## 相关文档

- [项目模块](./project-module) · [任务模块](./task-module) · [批次模块](./batch-module) · [项目成员绩效数据](./project-performance) · [Scheduler 与派题](./scheduler-and-task-dispatch)
