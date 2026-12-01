---
title: 目录扫描资源基线
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-25
---

# 目录扫描资源基线

`scripts/benchmark_dataset_scan.py` 测量真实 Celery Worker 对本地目录树的元信息扫描、取消与恢复开销（不打开图片正文，不创建 `DatasetItem`）。原图读取、页面查询与增量同步另见[原图读取基线](./dataset-read-benchmark)、[工作台规模测量](./dataset-workbench-benchmark.md)与[增量同步基线](./dataset-sync-benchmark)。

## 复现与清理

仅接受空业务库的独立 `e2e` 环境（普通 Worker 不继承迁移/测试连接）：

```bash
mkdir -p /tmp/aap-scan-benchmark
pnpm dev:worktree -- doctor --mode dev
pnpm dev:worktree -- exec --mode e2e -- sh -c \
  'DEBUG=false LOG_LEVEL=WARNING PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python scripts/benchmark_dataset_scan.py --output /tmp/aap-scan-benchmark/report.json'
```

清理与辅助单测：

```bash
pnpm dev:worktree -- doctor --mode e2e
pnpm dev:worktree -- destroy --mode e2e --confirm '<resources.confirmation>'
PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python -m unittest discover \
  -s scripts -p 'test_benchmark_dataset_scan.py' -v
```

`--sizes` 可选 `1000 10000 40000`；取消恢复与预算超限档始终执行。扫描异常排查见[目录观测扫描未完成](../how-to/debug-celery.md#目录观测扫描未完成)。

## 夹具与本地实测结果

环境：Linux、ext4、Xeon Gold 6238R（112 逻辑核）、251.5 GiB RAM（非独占、暖缓存，Worker 基线 RSS `237.4 MiB`，高水位 VmHWM `249.1 MiB`）。夹具含中文名、3 层目录、4×3 PNG（含部分损坏图）与每百项 1 个 `.tmp` 排除文件；因完成前会复核目录清单，遍历与 `DirEntry.stat` 包含枚举 + 最终重验两遍。

| 输入文件／子目录（选中/排除） | 完成时间（s） | 峰值 RSS（MiB） | Worker SQL 条数／耗时（s） | 目录遍历／stat 次数 | 目录遍历 p95（ms） |
| ----------------------------- | ------------: | --------------: | -------------------------- | ------------------- | -----------------: |
| 1,000／1（990 / 10）          |         0.611 |           242.4 | 307／0.175                 | 4／2,002            |              15.69 |
| 10,000／19（9,900 / 100）     |         3.959 |           244.1 | 2,161／1.102               | 40／20,038          |              14.86 |
| 40,000／79（39,600 / 400）    |        16.189 |           244.5 | 8,341／5.118               | 160／80,158         |              15.40 |

- **取消与恢复（10,000 文件）**：保存 11 目录 / 3,018 行检查点时提交取消（事务 `36.1 ms`，`93.9 ms` 后 Worker 收尾且源 FD 归零、旧 attempt 失写权）。恢复先重验 11 目录、再扫剩余 9 目录、最终重验 20 目录，用时 `3.154 s`（两轮共遍历 52 次 / `stat` 24,055 次，存在重验开销）。
- **预算拒绝验证**：单目录 `5,001` 项在 `0.510 s` 返回 `directory_too_large`（`5,000` 次 stat，不提交部分清单）；单轮 `50,001` 文件 / `102` 子目录在 `14.963 s` 返回 `scan_budget_exceeded`（保留部分检查点但 `complete=false`）。现行上限维持单目录 5,000 项、单轮 50,000 项 / 5,000 目录。
- **索引列表**：六档取 25 项均 ≤ 10 条 SQL、`12.9–31.5 ms`、零物理遍历与零普通文件打开。
- **瓶颈与边界**：40,000 文件档 SQL 执行占总耗时 `31.6%`；结果仅限本机暖盘合成目录，CephFS/NFS/跨站点需按场景另测。
