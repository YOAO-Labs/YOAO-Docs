---
title: Runbook：员工项目角色迁移与回滚
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# Runbook：员工项目角色迁移与回滚 {#runbook-员工项目角色迁移与回滚}

本手册执行「平台身份与项目职责分离」的**一次协调切换**（见 [ADR-0075](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0075-platform-identity-vs-project-authority.md)）：将账号级 `annotator` / `reviewer` 合并为平台 `employee`，授权改由项目成员角色决定，并在同一次维护窗口部署匹配的 API、worker 与前端。

> **基线说明**：新装数据库已将 `0173`/`0174` 合并进 `0001_baseline.py`，默认直接使用平台 `employee` + 项目成员角色模型，无需执行本迁移切换；本手册仅适用于维护合并前的历史库及复核遗留审阅证据/已签发 URL 边界。

- **Increment A（`0173`）**：加性准备与贡献者证据记录，向前/向后兼容，可独立部署；旧二进制仍可运行。
- **Increment B（`0174` + 新代码）**：**单次协调切换**，不可拆分部署数据库与各服务层。

::: warning 数据安全
`0174` 仅转换 `users.role`（全局 `annotator` / `reviewer` → `employee`）并回填**待处理**邀请的项目角色，**不改写成员关系行或成员角色**。成员歧义只能依据单独批准的行级修复清单处理。演练与切换命令仅对隔离演练库或已批准且完成停写备份的目标库执行。
:::

## 何时使用 {#何时使用}

- 上线员工身份与项目角色模型。
- 切换后出现角色不一致、预览 `409`、权限拒绝激增或旧 worker 持续写入。
- 评估回滚边界与恢复方式。

## 前置条件 {#前置条件}

- 已确认停写维护窗口，API、worker、前端可同版本切换。
- 已有评审通过的行级修复清单（若存在角色/成员歧义）及遗留审阅证据处置方案（**平台无自动贡献者回填工具**）。
- 已确认 worker 源码挂载方式（挂载需刷新 worker，烘焙需重建镜像）。
- 授权证据仅在所有 API/worker 写入者切换且旧写入排空后才完整可信。

## 1. 只读审计（迁移前） {#1-只读审计迁移前}

审计在 `0173` 之前也可运行（缺失列报 `NULL`/未知）。审计 LOGIN 不直接读私表；须由迁移角色 `owner` 按 Identity → Workspace → Labeling 顺序向同一受限 LOGIN（如 `role_auditor`）安装固定投影：

```bash
DB=annotation_prod
psql -U owner -d "$DB" -v grant_role_audit=1 -v expected_database="$DB" -v migration_role=owner \
  -v identity_owner=identity_code -v consumer_role=role_auditor \
  -f infra/docker/pg-identity-grants.sql
psql -U owner -d "$DB" -v grant_role_audit=1 -v expected_database="$DB" -v migration_role=owner \
  -v workspace_owner=workspace_code -v consumer_role=role_auditor \
  -f infra/docker/pg-workspace-grants.sql
psql -U owner -d "$DB" -v grant_role_audit=1 -v expected_database="$DB" -v migration_role=owner \
  -v labeling_owner=labeling_code -v consumer_role=role_auditor \
  -f infra/docker/pg-labeling-grants.sql
psql -U owner -d "$DB" -v audit_database="$DB" <<'SQL'
GRANT CONNECT ON DATABASE :"audit_database" TO role_auditor;
GRANT USAGE ON SCHEMA public TO role_auditor;
GRANT SELECT ON public.alembic_version TO role_auditor;
SQL
```

> 若目标库之后应用 `0173`，必须重新执行 `pg-labeling-grants.sql` 刷新 task 投影后再跑审计 CLI（固定 schema 见 `infra/docker/labeling-role-audit.schema.json`；CLI 不自动安装或刷新关系）。

```bash
cd apps/api
uv run python scripts/audit_project_roles.py --pretty
# 落盘版本化 JSON 报告（不含哈希、token 或签名 URL）
uv run python scripts/audit_project_roles.py --output /tmp/role-audit-before.json
```

退出码：`0` 审计完成（发现项不判失败）；`2` 连接或 schema 错误。核对报告中的：

- 全局/成员角色不一致、未知/空角色、非法管理 owner、管理员成员关系。
- 无有效成员身份的生效任务/继承批次指派与停用账号未完成工作（启用的 `super_admin` 与合法管理身份的本项目负责人走管理通道，无需补建成员关系）。
- 合法的跨项目混合角色（与真实不一致分列）、待处理邀请分类，以及完整/不完整/缺失的审阅贡献者证据。

## 2. 演练（隔离库） {#2-演练隔离库}

1. 从许可快照恢复一次性隔离库（无快照时经许可对未迁移 dev 库做只读一致性备份至 Git 外 `0700`/`0600` 目录并记录 revision、时间与 SHA-256；演练快照不可替代正式停写备份）。
2. 校验 Alembic revision 图，按序应用 `0173` → `0174` 并重跑审计对账；检查成员过滤后的仪表盘/候选查询计划。
3. 验收矩阵：两个项目负责人 `MA`/`MB` + 员工 `U`（A-annotator / B-reviewer）、`V`（相反）+ 不可访问项目 `C`，验证 A/B/C 可见性与写入、邀请接受、角色变更、自审拒绝与结果交付。
4. 恢复验收：转换后恢复原快照，逐表比对原始角色、数据、序列、物化视图与 schema（PostgreSQL 可能将 CHECK 数组转换改写为语义等价的逐元素转换，须核实而非跳过），并验证 `0174` downgrade 拒绝后零数据变化。

## 3. 冻结与备份 {#3-冻结与备份}

1. 冻结应用写入、成员/邀请变更与受影响队列消费者，排空在途写入。
2. 生成经验证可恢复的**迁移前快照**（受限访问）；它是重开写入前受限回滚的唯一依据。

## 4. 转换与部署 {#4-转换与部署}

1. 应用 `0173` → `0174`：仅将全局 `annotator` / `reviewer` 转为 `employee`（含停用账号且不重激活），保留 ID、成员角色与历史；待处理项目邀请先回填项目角色再规范平台角色。
2. 同窗口部署匹配的 API、worker 与前端，阻止旧 API/worker 继续写入；按挂载方式刷新 worker 或重建镜像。

## 5. 复核与重开 {#5-复核与重开}

1. 重跑 `audit_project_roles.py` 并与迁移前报告对账。
2. 跑验收矩阵：A-annotate / B-review / C-denied、邀请接受、角色变更（预检 → CAS）、自审拒绝、导出拒绝 annotator/viewer、结果交付。
3. 对账通过后重开写入与消费者；持续观察权限拒绝、预览版本冲突、死锁与被拒旧 worker 写入（日志记请求/实体 ID，指标标签禁用无界 `project_id`）。

## 回滚 {#回滚}

::: danger 0174 的 downgrade 在任何窗口都拒绝
`0174` 的 downgrade **始终抛错**，无法通过自动降级回退到全局角色模型。
:::

- **重开写入之前**：恢复精确的迁移前快照并回退旧二进制（业务数据回滚）。
- **重开写入之后**：新模型写入无法无损回退——推荐保留新 schema 向前修复，或经业务确认按迁移前快照做显式数据回滚（丢失快照后写入）。
- 若在仅应用 `0173` 后回退旧二进制：旧二进制不维护加性列，重新启用前须归档已采集证据并将区间内可变任务标记为「完整性未知」，不可信任遗留数组。

权限边界见 [ADR-0075](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0075-platform-identity-vs-project-authority.md)。[实施与恢复演练记录](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/plans/archive/1789807315_project-scoped-employee-roles.md#outcome)不能代替目标库的备份与切换验收。

## 遗留审阅证据 {#遗留审阅证据}

任务贡献者证据分三态且不可互替：

- **已知为空**：`annotation_contributor_ids = []`（尚无记录贡献者，不证明审核轮次完整）。
- **未知**：列为 `NULL`、结构畸形，或缺少有效 `review_round_id` + `review_submitter_id` + 完整集合。
- **完整**：当前审核轮次具备有效冻结集合与提交者。

未知证据会阻断审核写入（`409 review_contributors_unknown`），不按全局角色回退，也不视为空。无自动回填工具：仅能凭可信完整历史经批准修复（日志起始晚于历史提交或未验证采集不可宣称完整；仅「活跃作者快照」不足以证明完整），或用启用证据记录后的新版本新建任务重新标注提交（不可复制旧证据或仅重提旧任务）。已完成任务保留原状态与历史证据。

## 已签发 URL 的边界 {#已签发-url-的边界}

撤销成员/角色后新写入立即失败，已签发直接存储 URL 到期前仍可用：

- **下载链接**：1 小时（向下一个 10 分钟缓存窗口对齐）。
- **导出链接**：7 天（同样受 10 分钟对齐约束）。
- **评论附件**：已改用认证 API 下载（复核当前权限与原凭证），不再签发匿名 URL；升级前签发的 5 分钟旧链仍按原期限有效。

## 相关 {#相关}

- [升级指南](/ops/upgrade-guide)
- [安全模型](/ops/security/)
- [可见性与权限](/dev/concepts/visibility-and-permissions)
- [ADR-0075 平台身份与项目职责分离](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0075-platform-identity-vs-project-authority.md)
