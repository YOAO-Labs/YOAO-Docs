---
audience: [super_admin]
type: reference
status: stable
last_reviewed: 2026-12-24
---

# 离线分析面板（DuckDB）

超级管理员可在 `/admin/analytics` 查看近 7、30 或 90 天的运营数据（API `days` 参数支持 1–365，默认 30）。Celery Beat **每日 02:30 UTC** 发送同步任务，消费 `cleanup` 队列的 Worker 将 `task_events` 与 `audit_logs` 增量写入 DuckDB。API 只读同一文件。

## 面板口径与对应接口

接口：`GET /api/v1/admin/analytics/{panel_name}?days=30`

| 面板 | `panel_name` | 数据源与统计口径 |
| --- | --- | --- |
| 团队日吞吐 | `throughput_daily` | `task_events.kind='annotate'` 按日聚合提交次数 |
| Reject 原因分布 | `reject_rate_by_type` | `was_rejected=true AND reject_reason_type IS NOT NULL`；4 类枚举：`missing`（漏标）/ `extra`（多标）/ `wrong_label`（类别错误）/ `wrong_geometry`（位置/尺寸不准）；**旧数据 `NULL` 不计入分母** |
| 标注耗时分布 | `duration_dist` | `kind='annotate'` 的 `claim → submit` 间隔（样本数 / p50 / p95 / 均值）；底层单位 ms，前端除以 1000 显示为秒 |
| 工时热力图 | `activity_heatmap` | `kind='annotate'` 的 `started_at`，按星期（`0=周日..6=周六`）× 24 小时聚合计数 |

## 空态 vs 503「数据初始化中」

- **正常空态**：DuckDB 已初始化但当前时间范围无匹配事件（样本数 0）。
- **`503` 数据初始化中**：先检查首次同步是否完成，再确认 Worker 和 API 使用同一份分析库。

源码开发默认读取 `<YOAO_DATA_DIR>/analytics/analytics.duckdb`，即仓库下的 `./data/analytics/analytics.duckdb`。显式设置 `DUCKDB_PATH` 时，读写进程须指向同一文件。生产 Compose 绑定宿主机的 `analytics/`，LAN 使用独立的 `duckdb` 卷，两者的[容器内路径相同](/ops/deploy/ml-backend-maintenance#artifact-paths)。

请运维人员在生产 Compose 项目目录手动触发一次同步。LAN 部署将下例两个 `-f` 参数替换为 `-f docker-compose.lan-prod.yml`。

```bash
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml \
  exec -T celery-worker celery -A app.workers.celery_app call app.workers.analytics.sync_to_duckdb
```

命令返回任务 ID 只表示任务已提交。待 Worker 日志显示同步成功后，再从 API 容器核对文件更新时间并刷新面板：

```bash
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml \
  exec -T api ls -lh /var/lib/yoao/analytics/analytics.duckdb
```

## 容量边界与迁移 ClickHouse 触发条件

DuckDB 以单文件列存、`read_only=True` 多 reader 并发安全支撑约**亿级行**分析负载（避免在 PostgreSQL 宽表跑 `percentile_cont` 拖垮业务库）。出现以下任一信号时应迁移至 ClickHouse：

- `task_events` 单月增量超过 **1,000 万行**
- 单面板查询耗时持续 **> 10s**
- 多并发只读出现锁等待
