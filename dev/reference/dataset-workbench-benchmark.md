---
title: 数据集工作台规模测量
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-25
---

# 数据集工作台规模测量

`scripts/benchmark_dataset_workbench.py` 在真实 PostgreSQL、Redis 与 MinIO 上测量已登记数据集索引的分页、组合筛选、检查器与关联项目统计性能。

## 复现与清理

仅接受当前工作树归属且业务表为空的 `e2e` 环境（拒绝清空已有数据，不影响 `dev`）：

```bash
pnpm dev:worktree -- doctor --mode dev
pnpm dev:worktree -- exec --mode e2e --api-port 8200 --web-port 3200 -- \
  apps/api/.venv/bin/python scripts/benchmark_dataset_workbench.py seed \
  --fixture /tmp/aap-dataset-benchmark/fixture.json
pnpm dev:worktree -- exec --mode e2e --skip-migrations --api-port 8200 --web-port 3200 -- \
  apps/api/.venv/bin/python scripts/benchmark_dataset_workbench.py measure \
  --fixture /tmp/aap-dataset-benchmark/fixture.json \
  --output /tmp/aap-dataset-benchmark/api.json
pnpm dev:worktree -- up --mode e2e --skip-migrations --api-port 8200 --web-port 3200
```

- **夹具规模**：2 个数据集（1,000 与 10,000 索引，各含 40 张真实扫描登记的 48×32 PNG 及 WebP 预览，其余为 unverified 合成索引），各关联 2 项目（总计 22,000 任务、2,200 标注）。`measure` 先用迁移账号执行 `ANALYZE` 再切普通运行账号采样（每组预热 2 次、采样 10 次、并发 1、页大小 20；10 次采样 p95 即最大值）。
- **清理**：`stop --mode e2e` → `doctor --mode e2e` 取 `resources.confirmation` → `destroy --mode e2e --confirm <confirmation>` 并删除 `/tmp/aap-dataset-benchmark`。隔离规则见[多工作树环境](../how-to/worktree-environments.md)。

## API 实测基线与分页优化前后对照

环境：Linux、Xeon Gold 6238R（112 逻辑核）、251.5 GiB RAM、PostgreSQL 16.14、Python 3.12.11（非独占主机）。

优化将原本在 `LIMIT/OFFSET` 前构造完整可用性详情的查询，改为先用物化 CTE 算 total 与当前页 IDs，再回填详情，并拆分引用/托管分支避免全表触发来源变化子查询（`EXPLAIN ANALYZE` 10,000 条样本由 `1,011.12 ms`（含 JIT 956.12 ms）降至 `23.01 ms` 且未触发 JIT）。同夹具前后对照（单位 ms，p50/p95）：

| 操作                            | 1,000 条优化前 | 1,000 条优化后 | 10,000 条优化前    | 10,000 条优化后 | SQL 条数 |
| ------------------------------- | -------------- | -------------- | ------------------ | --------------- | -------: |
| 首页 20 项                      | 53.55／65.32   | 33.84／42.93   | 423.02／449.71     | 37.94／41.39    |       26 |
| 第二页 20 项                    | 54.70／60.71   | 32.58／40.28   | 417.06／424.38     | 39.17／44.55    |       26 |
| 末页 20 项                      | 59.63／60.60   | 32.41／38.55   | 1,516.31／2,811.99 | 39.30／40.85    |       26 |
| 文件名＋PNG＋已知尺寸＋宽度条件 | 72.87／81.43   | 110.16／116.55 | 488.03／510.32     | 149.91／157.17  |       26 |
| 指定真实目录来源                | 37.74／46.09   | 33.06／37.28   | 262.96／307.50     | 43.65／47.19    |       27 |
| 工作台状态与项目摘要            | 34.35／37.88   | 24.77／27.36   | 1,436.51／1,497.41 | 117.97／124.86  |        6 |
| 单项检查器 JSON                 | 16.00／22.71   | 16.26／21.95   | 15.75／20.19       | 16.08／17.93    |        7 |

纯元数据请求托管 S3 调用均为 0。注意 1,000 条组合过滤略有上升（72.87 → 110.16 ms）；未优化前统计信息不完整曾触发 245 个 JIT 函数导致 ~3.2s 抖动，因此测量前务必由表 owner 执行 `ANALYZE`。

## 浏览器端基线（Headless Chrome 150，1440×1000）

每档每操作采样 5 次（优化前基线，Vite 开发模式）：

| 浏览器操作                  | 1,000 条 p50／p95（ms） | 10,000 条 p50／p95（ms） |
| --------------------------- | ----------------------- | ------------------------ |
| 表格切网格，当前页预览就绪  | 494.3／542.7            | 457.8／498.6             |
| 网格下一页，JSON 与预览就绪 | 547.3／614.2            | 962.0／1,031.3           |
| 打开单项检查器              | 105.1／124.5            | 109.6／126.6             |
| 点击读取只读预览            | 69.1／75.4              | 69.8／73.0               |
| 进入项目一统计              | 137.0／194.8            | 322.0／403.0             |
| 切换项目二统计              | 87.6／106.9             | 246.2／255.4             |

- 每页成功预览恰为 20 次（应用调度并发槽 2；开发模式 StrictMode 另触发 2 次取消尝试，瞬时并发峰值 4）。`img loading="lazy"` 不会推迟前置认证 Blob 请求。表格与检查器默认不拉图，且所有交互均不自动拉取原图。

## 解释边界

UI 默认每页 20（可选 10/20/50/100，API 上限 200）。本基线仅测小图合成索引的本地数据库/分页开销，不代表生产大图解码、跨站点网络或高并发吞吐。
