---
title: Audit 运行时
audience: [dev, ops]
type: reference
status: experimental
last_reviewed: 2026-12-01
---

# Audit 运行时

`apps/api/app/modules/audit/` 持有审计追加、查询、公开事件/日聚合关系及分区维护归档。公开 REST 保留原角色、项目范围、分页与事务边界。一次性维护进程复用 API 镜像，单独配置维护 LOGIN 与归档存储凭据。

## 数据与事务契约

- **固定 PostgreSQL 能力**：业务追加走 `aap-audit-append/v1`（`append_events(jsonb)`，保留调用方 flush/commit/rollback），查询走 `aap-audit-query/v1`（`query_events(jsonb)`）；只读关系为 `audit_events` 与 `audit_daily_facts`。
- **HTTP 元数据旁路（best-effort）**：响应后投递 Celery，broker 失败同步回退，不影响业务响应；因提前 ACK 及结果不明回退，**不提供可靠投递或去重保证**（业务审计仍严格随业务事务提交）。存储故障以独立超时事务记录，不提交业务会话。
- **维护命令 `aap-audit-maintenance/v1`**：入口 `yoao_audit_v1.maintenance_command(jsonb)`（拒绝未知字段）：

| `operation` | 作用与锁/原子语义 |
| --- | --- |
| `partitions` / `ensure` | 列月分区（名/UTC 范围/OID）；按月首建缺失分区并核对附着与边界 |
| `snapshot` / `drop` | `snapshot` 对已完成月份加 `ACCESS EXCLUSIVE` 锁至事务结束；`drop` 仅在同一事务持锁时退役（禁归档当前/未来月） |
| `archive_event` / `refresh_daily` | 追加 `audit.archive` 事件 / 并发刷新 UTC 日聚合 |

> 上传成功后才退役分区（上传失败保留分区，数据库失败回滚）；跨系统提交失败可能遗留对象，下次按同月重试。维护命令还承接 `_test`/`_e2e` 库下受标记保护的 E2E seed 审计清理（不开放普通删除）。

## 独立维护 CLI 与凭据隔离

`yoao-audit-maintenance` 提供 `ensure-partitions`（默认补当前+未来 3 月）、`archive-partitions`（归档超 12 个月分区）、`refresh-daily`（刷新已完成 UTC 日聚合），启动校验 LOGIN 仅持单函数权限（无私表/序列/DDL 权）：

```bash
docker compose --env-file .env.audit -f docker-compose.yml -f docker-compose.audit.yml \
  --profile maintenance run --rm --build audit-maintenance ensure-partitions
```

- **凭据**：`AUDIT_MAINTENANCE_DATABASE_URL(_FILE)`（直值与 `_FILE` 二选一）；归档专用 `AUDIT_MAINTENANCE_ARCHIVE_S3_ENDPOINT_URL` / `REGION` / `BUCKET` / `ACCESS_KEY_ID(_FILE)` / `SECRET_ACCESS_KEY(_FILE)`（仅需桶检查+上传权，无需建桶/删对象）。调度交接时仅启用一个调度来源。
- **管理员只读归档**：设置 `AUDIT_ARCHIVE_READ_S3_ENDPOINT_URL` 后改用独立只读身份（仅 LIST/GET，失败不回退通用身份）。

## 权限与采用边界

- 先跑完整迁移再安装 `module-data-grants.sql` 的 Audit NOLOGIN owner；普通 API/worker 不持父表、分区、归档发布表、私有物化视图或序列权限。独立维护 LOGIN 由 `infra/docker/audit-grants.sql`（`-v grant_maintenance=1`）授予单函数。
- 平台流式归档（`bo0485`）在原事务锁内发布管理员可读归档记录并推进 Jobs 回执；独立 CLI 沿用单函数 LOGIN，**不生成**可供管理员 API 读取的发布记录。源码集成与切换进度见[模块台账](/dev/concepts/module-deployment#剩余工作台账)。
