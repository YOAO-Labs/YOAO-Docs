---
title: 新增数据库迁移
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-23
---

# How-to：Alembic 迁移

## 新增迁移

在 `apps/api` 下运行 `uv run alembic heads`，将唯一的 head 用作新迁移的 `down_revision`。在 `alembic/versions/` 新增迁移文件。`0001_baseline.py` 自带建库 SQL 和初始化逻辑。后续文件名和 `revision` 按四位数字递增，例如 `0002_add_index.py` 对应 `revision = "0002"`、`down_revision = "0001"`。已安装的数据库不会重新执行基线，不要修改基线来升级已有库。

核对模型与 SQL：

- 检查列类型、约束是否对
- 删除无关变更（Alembic 偶尔误识别）
- 大表加索引时考虑 `op.create_index(..., postgresql_concurrently=True)`

## 应用

```bash
uv run alembic upgrade head        # 升到最新
uv run alembic current             # 查看当前版本
uv run alembic history             # 查看版本历史
```

旧开发库与新链不兼容，即使版本号同为 `0001`。按[升级指南](../../ops/upgrade-guide#baseline)备份后另建空库。基线不支持降级，不能用 `stamp` 跳过安装。

## 前向迁移验证

`scripts/validate_migrations.py` 在独立的一次性数据库执行两个阶段：

1. `fresh`：从空库升级到当前 head，核验关键列、默认值、分区、物化视图、权限、内置渠道、密钥和数据库身份。
2. `forward`：从基线升级到 head，检查密钥和内置渠道身份是否保留，再次执行升级时确认初始化状态不变。

后续涉及数据转换的迁移，还需从真实前置版本验证数据保留、拒绝条件和事务回滚。不要在共享的 head 库上原地降级。

```yaml
# ci.yml 的 API schema 作业，PostgreSQL 已就绪
- name: Migration validation
  working-directory: apps/api
  env:
    AAP_MIGRATION_VALIDATION_OWNER: ci:${{ github.run_id }}
    MIGRATION_DATABASE_URL: ${{ env.DATABASE_URL }}
  run: uv run python ../../scripts/validate_migrations.py
```

本前向 runner 要求一次性本地 PostgreSQL 库和可 `CREATE DATABASE` 的连接角色；
它只创建/删除有归属标记的 `<库名>__mv_{fresh,forward}`，成功与失败都会清理，
绝不改动基础库 schema。它不调用 `pg_dump`／`pg_restore`；这些客户端仍由独立的
当前 head 备份／恢复和消费者恢复验收使用。`--json` 的
`qualification: forward-only` 仅记录上述前向验证，不声称降级、备份恢复或
quarantine 已通过，也不能替代仍必需的恢复套件。
`--fail-after {create,fresh,forward}` 保留失败路径清理的注入入口。

`scripts/alembic_migration_policy.py` 只报告当前链：默认打印 head，
`--json` 输出升级顺序。多 head、merge、孤儿分支、未知父版本和循环仍 fail closed；
历史不可逆标记不再决定前向升级是否可验收。该脚本不授权 `stamp` 或 downgrade。

本地验证：

```bash
pnpm dev:worktree -- init --mode test
pnpm dev:worktree -- exec --mode test -- \
  bash -lc 'cd apps/api && .venv/bin/python ../../scripts/validate_migrations.py'
```

## 同步数据修复

如果迁移涉及数据迁移（不只 schema），在 `upgrade()` 里写 SQL：

```python
def upgrade() -> None:
    op.add_column("widgets", sa.Column("status", sa.String, nullable=True))
    op.execute("UPDATE widgets SET status = 'active' WHERE status IS NULL")
    op.alter_column("widgets", "status", nullable=False)
```

## 测试

```bash
uv run python ../../scripts/tests/test_alembic_migration_policy.py
```

## 不允许

- ❌ 破坏性迁移没有明确的数据处置、前向升级保护和失败原子性验证
- ❌ 在迁移里 import ORM 模型（迁移要锁定 schema 时点的 DDL，不依赖运行时模型）
- ❌ 跨多个 PR 才能完成的迁移（一个 PR 一个迁移单元）
