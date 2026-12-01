---
audience: [super_admin]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# 离线分析面板（DuckDB）

`/admin/analytics` 为 `super_admin` 专属的离线运营分析视图，由 Celery beat **每日 02:30 UTC** 将 `task_events` 与 `audit_logs` 增量同步到本地 DuckDB 文件（`./data/duckdb/analytics.duckdb`），支持近 7 / 30 / 90 天（API `days` 参数支持 1–365，默认 30）。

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
- **`503` 数据初始化中**：首次 Celery beat 尚未执行或 DuckDB 文件被删除，可手动触发同步：

```bash
docker exec ai-annotation-platform-celery-worker-1 \
  celery -A app.workers.celery_app call app.workers.analytics.sync_to_duckdb
ls -lh ./data/duckdb/analytics.duckdb
```

## 容量边界与迁移 ClickHouse 触发条件

DuckDB 以单文件列存、`read_only=True` 多 reader 并发安全支撑约**亿级行**分析负载（避免在 PostgreSQL 宽表跑 `percentile_cont` 拖垮业务库）。出现以下任一信号时应迁移至 ClickHouse：

- `task_events` 单月增量超过 **1,000 万行**
- 单面板查询耗时持续 **> 10s**
- 多并发只读出现锁等待
