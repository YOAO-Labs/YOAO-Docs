---
title: Runbook：任务编辑锁域切换
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# Runbook：任务编辑锁域切换 {#runbook-任务编辑锁域切换}

本手册执行一次前向切换：将活跃写者从历史 `aap:task-edit-lock:<UUID>` advisory 域迁至 `task-edit-lock:<UUID>`，由迁移 `bo0466` 与同版本 API/worker/模块产物共同完成（不改变锁表结构、租约、接管规则、函数签名或授权）。

> **基线说明**：新装数据库已将 `bo0466` 合并进 `0001_baseline.py`，默认直接使用 `task-edit-lock:<UUID>` 域，无需执行本切换；本手册仅适用于维护合并前的历史库及排查残留旧锁域冲突。

::: danger 只能整体切换
旧域与新域互不排斥，并存会破坏任务编辑与标注写入互斥。须在停写维护窗口排空全部旧写者后再执行，不可单升数据库或单换部分消费者。
:::

## 影响范围 {#影响范围}

以下入口共享该域，须同窗口更新（迁移仅替换 `yoao_labeling_v1` 四个函数正文，不扩权）：

- Labeling `yoao_labeling_v1.task_edit_lock_command(jsonb)`：API 编辑锁、审批、视频预测采纳、Mask 编辑与最终写入围栏
- API active-learning 候选编辑围栏（共用 `TaskLockService`）
- 视频选集 `yoao_labeling_v1.lock_video_input_manifest_member(...)`
- Identity 离职 `yoao_labeling_v1.lock_identity_offboarding_work(...)`
- Workspace 成员变更 `yoao_labeling_v1.lock_membership_work(...)`

## 前置条件 {#前置条件}

- 维护窗口可停止任务编辑、送审/审核、预测采纳、视频选集、成员变更与离职处理，并排空在途事务。
- 保留经验证可恢复的迁移前备份/快照，记录当前 Alembic revision。
- 迁移连接具备数据库 owner/超级用户权限（函数由 `labeling_code` 等模块 owner 持有）。
- API、Celery worker、Labeling/视频/Assets/Identity/Workspace 调用方同窗口就绪，且无临时脚本或维护会话持有上述函数 EXECUTE。

## 1. 切换前只读核对 {#1-切换前只读核对}

确认四个函数仍全部使用旧域（预期 `task_edit_lock_command` 含 `7` 处旧域引用，其余三个各 `1` 处；`current_occurrences` 均为 `0`，异常则停止排查，勿手工修补）：

```sql
SELECT p.oid::regprocedure,
       (pg_catalog.length(p.prosrc)
         - pg_catalog.length(pg_catalog.replace(p.prosrc, '''aap:task-edit-lock:''', '')))
         / pg_catalog.length('''aap:task-edit-lock:''') AS legacy_occurrences,
       (pg_catalog.length(p.prosrc)
         - pg_catalog.length(pg_catalog.replace(p.prosrc, '''task-edit-lock:''', '')))
         / pg_catalog.length('''task-edit-lock:''') AS current_occurrences
FROM pg_catalog.pg_proc AS p
WHERE p.oid IN (
  'yoao_labeling_v1.task_edit_lock_command(jsonb)'::regprocedure,
  'yoao_labeling_v1.lock_video_input_manifest_member(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure,
  'yoao_labeling_v1.lock_identity_offboarding_work(uuid,uuid[])'::regprocedure,
  'yoao_labeling_v1.lock_membership_work(uuid,uuid,text,boolean)'::regprocedure
)
ORDER BY p.oid::regprocedure::text;
```

检查是否仍有可进入锁域的其他连接（预期为空；存在连接时应停对应服务等待提交，勿粗暴 `pg_terminate_backend`）：

```sql
SELECT a.pid, a.usename, a.datname, a.state, a.backend_type, a.query_start
FROM pg_catalog.pg_stat_activity AS a
WHERE a.pid <> pg_catalog.pg_backend_pid()
  AND a.datid = (SELECT oid FROM pg_catalog.pg_database
                 WHERE datname = pg_catalog.current_database())
  AND a.usesysid IS NOT NULL
  AND (
    pg_catalog.has_function_privilege(a.usesysid,
      'yoao_labeling_v1.task_edit_lock_command(jsonb)', 'EXECUTE')
    OR pg_catalog.has_function_privilege(a.usesysid,
      'yoao_labeling_v1.lock_video_input_manifest_member(uuid,uuid,uuid,jsonb,jsonb)', 'EXECUTE')
    OR pg_catalog.has_function_privilege(a.usesysid,
      'yoao_labeling_v1.lock_identity_offboarding_work(uuid,uuid[])', 'EXECUTE')
    OR pg_catalog.has_function_privilege(a.usesysid,
      'yoao_labeling_v1.lock_membership_work(uuid,uuid,text,boolean)', 'EXECUTE')
  )
ORDER BY a.pid;
```

## 2. 停止准入并排空 {#2-停止准入并排空}

1. 停止 API 写入入口、任务编辑/审批/预测采纳 worker 及视频、Identity 离职、Workspace 成员变更调用方。
2. 等待在途事务结束并确认上步连接查询为空。
3. 停止所有可能直接以旧域取锁的旧 API 进程（不可与新版本并行）。

## 3. 应用迁移与部署 {#3-应用迁移与部署}

1. 应用 `bo0466`（前置 `bo0465`）：自动核对四函数正文/owner/`search_path`、拒绝未排空写者连接或活跃旧/新域 advisory key、重写正文并复核（偏差即回滚）。
2. 同窗口部署匹配的 API、worker、Labeling 包与各调用方。
3. 重跑既有 owner/runtime/Labeling 授权脚本（不扩大权限），全部成功后重开准入。

## 4. 切换后核对 {#4-切换后核对}

复核正文仅在新域取锁（预期 `uses_current_domain = true`、`acquires_legacy = false`；旧域字面量仍会出现在失败关闭检测分支，属预期行为）：

```sql
SELECT p.oid::regprocedure,
       p.prosrc LIKE '%''task-edit-lock:''%' AS uses_current_domain,
       p.prosrc ~ 'pg_(try_)?advisory_xact_lock\(\s*hashtextextended\(\s*''aap:task-edit-lock:'
         AS acquires_legacy
FROM pg_catalog.pg_proc AS p
WHERE p.oid IN (
  'yoao_labeling_v1.task_edit_lock_command(jsonb)'::regprocedure,
  'yoao_labeling_v1.lock_video_input_manifest_member(uuid,uuid,uuid,jsonb,jsonb)'::regprocedure,
  'yoao_labeling_v1.lock_identity_offboarding_work(uuid,uuid[])'::regprocedure,
  'yoao_labeling_v1.lock_membership_work(uuid,uuid,text,boolean)'::regprocedure
)
ORDER BY p.oid::regprocedure::text;
```

运行时抽样核对单个任务：

- 一会话持 `task-edit-lock:<UUID>` 时：另一会话调 `task_edit_lock_command('try_final_scope')` 返回 `available=false`；`lock_membership_work` 返回 `resource_busy`；`lock_identity_offboarding_work` 返回 `false`。
- 人为持旧域 `aap:task-edit-lock:<UUID>` 时：新函数分别以 SQLSTATE `55006`（API 映射 `503`）、`resource_busy` 或 `false` 失败关闭，不另取新锁继续执行。
- 正常释放后工作台可重新获取锁，不再出现新旧域并存。

## 5. 回滚边界 {#5-回滚边界}

`bo0466` downgrade 始终抛错，无自动回退：

- **重开新写入之前**：恢复迁移前快照并回退旧产物。
- **重开新写入之后**：向前修复并保持新版本，或经业务确认按迁移前快照做显式数据回滚（丢失快照后写入）；严禁新旧域混跑。

## 相关 {#相关}

- [Task Lock 架构](/dev/concepts/task-locking)
- [升级指南](/ops/upgrade-guide)
- [模块部署](/dev/concepts/module-deployment)
