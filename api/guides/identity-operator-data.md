---
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# Identity 运维数据能力

本页汇总测试夹具、历史角色审计与账号运维 CLI 使用的 Identity 专用 PostgreSQL 能力（**均不授予普通应用 LOGIN**）。私有 HTTP、账号锁与部署边界见[Identity 运行协议](./identity-runtime)。

## 门控 E2E 夹具

`aap-identity-e2e-fixtures/v1` 为受控测试运维契约：`yoao_identity_fixture_v1.account_profiles` 仅在数据库名小写以 `_test`/`_e2e` 结尾时返回原 `UserOut` 21 字段（security barrier，不含密码哈希或凭据代际）。

- **7 项固定写能力**：`create_account`、`mark_manual_inactive`、`create_invitations`、`delete_accounts`、`delete_reset_tokens`、`delete_invitations`、`delete_organization_members`（均校验库名后缀、调用方持事务、无动态 SQL）。
- **授权与隔离**：仅可信 operator 经 `identity-grants.sql`（`-v grant_e2e_fixture=1`）追加，无私表权；完整 E2E seed 走独立 owner 夹具进程，不放宽普通 API（见[测试边界](/dev/testing)与[模块台账](/dev/concepts/module-deployment#identity-门控-e2e-夹具)）。

## 历史角色审计关系

`aap-identity-role-audit/v1` 提供 3 个只读关系（经 `infra/docker/identity-grants.sql -v grant_role_audit=1` 授予审计 LOGIN，无私表/email/token 权）：

| 关系 | 字段与用途 |
| --- | --- |
| `yoao_identity_audit_v1.account_roles` | `id`、原始 `role`、`is_active`（含 NULL/未知/停用行） |
| `yoao_identity_audit_v1.invitation_facts` | `id`/`project_id`/`role`/`project_role`/`expires_at`/`accepted_at`/`revoked_at`/`invited_by`（兼容缺列旧库返回 NULL） |
| `yoao_identity_audit_v1.schema_capabilities` | 单行布尔 `invitation_project_role` |

审计 CLI 使用 `REPEATABLE READ, READ ONLY`，缺权限返回退出码 `2` 不降级读私表；详见[项目角色迁移手册](/ops/runbooks/project-role-migration)与[历史角色审计](/dev/concepts/module-deployment#identity-历史角色审计)。

## 运维账号选择

`aap-identity-scale-seed-actors/v1`（`identity-grants.sql -v grant_scale_seed=1`）提供两项 `STABLE` 只读能力（不暴露创建时间，不拆跨连接查询）：

- `read_scale_seed_super_admin()`：最早创建的 `super_admin`（含停用）。
- `read_scale_seed_annotator(uuid[])`：候选中最早创建的启用账号（不限平台角色）。

详见[运维账号选择](/dev/concepts/module-deployment#identity-运维账号选择)。

## 运维账号 provisioning

- **开发主种子（`aap-identity-seed-persona/v1`）**：`create_seed_persona_account(jsonb)`（`identity-grants.sql -v grant_seed_operator=1`），按精确 email 复用已有账号（含停用/角色漂移），缺失才建，主脚本拒 `production`。COCO8/视频示例复用同能力；见[主种子账号](/dev/concepts/module-deployment#主种子账号与演示成员)与[媒体种子边界](/dev/concepts/module-deployment#媒体种子-identity-边界)。
- **Bootstrap / Import CLI（`aap-identity-provisioning/v1`）**：Migration 0252 提供 `read_provisioning_account(text)` 与 `create_provisioning_account(jsonb)`（`identity-grants.sql` 的 `grant_provisioning` 分节）：
  - `bootstrap_admin`：按单 email 判重复用；新建同事务经 `yoao_audit_v1.record_identity_bootstrap_admin` 写 `system.bootstrap_admin` 审计（`{email}`）。
  - `import_admin`：查精确 email `admin`；不存在且环境严格为 `production` 时拒绝自动创建弱口令 `admin/123456` 并抛错，非生产环境创建但不写审计。并发重名按 `23505` 中止不重试；业务写入锁复用[账号事实锁](./identity-runtime#调用方事务内的账号事实锁)。
