---
title: 本地增量同步资源基线
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-25
---

# 本地增量同步资源基线

`scripts/benchmark_dataset_sync.py` 测量已采纳目录来源的一整轮增量同步（调度推进 → 扫描 → 完整预检 → 纯新增登记 → 调度回 `idle` 且最后任务收尾）。补充[目录扫描](./dataset-scan-benchmark)、[原图读取](./dataset-read-benchmark)与[训练准备](./dataset-training-benchmark)基线。

## 复现与清理

仅接受空业务库的独立 `e2e` 环境（普通 Worker 不携迁移/测试 DSN，无需 Web/API/Beat）：

```bash
mkdir -m 700 /tmp/aap-sync-benchmark
pnpm dev:worktree -- doctor --mode dev
pnpm dev:worktree -- exec --mode e2e -- env \
  DEBUG=false LOG_LEVEL=WARNING PYTHONDONTWRITEBYTECODE=1 \
  apps/api/.venv/bin/python scripts/benchmark_dataset_sync.py \
  --output /tmp/aap-sync-benchmark/report.json
```

默认跑 `1000` 与 `10000` 两档（`--sizes 1000` 仅小档）；报告权限 `0600` 并校验源码指纹。清理与辅助单测：

```bash
pnpm dev:worktree -- doctor --mode e2e
pnpm dev:worktree -- stop --mode e2e
pnpm dev:worktree -- destroy --mode e2e --confirm '<resources.confirmation>'
PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python -m unittest discover \
  -s scripts -p 'test_benchmark_dataset_s*.py' -v
```

## 工作负载与实测记录

环境：Linux/ext4、Xeon Gold 6238R（112 逻辑核）、Python 3.12.11（非独占、暖目录，来源缓存策略 `none`）。每档写入真实 PNG（3 层目录、32×24 / 256×192 / 1024×768），先真实采纳建基线（1,000 / 10,000 档基线准备分别 `251.54 s` / `2,533.30 s`，单列排除），再顺序测「无变化」与「新增 1%」两轮（显式置到期以排除 15min 周期与 60s 轮询等待）。

| 文件档／轮次        | 整轮耗时（s） | Worker CPU（s） | 峰值 RSS（MiB） | SQL 条数／执行时间（s） | 全轮任务数 |
| ------------------- | ------------: | --------------: | --------------: | ----------------------- | ---------: |
| 1,000／无变化       |        93.107 |           57.64 |          303.01 | 118,055／29.974         |         45 |
| 1,000／新增 10 文件 |        96.832 |           60.21 |          314.44 | 121,878／31.172         |         47 |
| 10,000／无变化      |       933.155 |          578.71 |          375.80 | 1,176,509／302.353      |        405 |
| 10,000／新增 100 文件 |     968.287 |          604.95 |          378.62 | 1,211,882／313.235      |        415 |

- **核心发现**：四轮均保证旧 Item/Asset/采纳修订与源目录一致；但**每轮仍完整重读全部旧文件**（1,000 / 10,000 档分别重读 `1,566,860 / 15,681,860 B`），且新增文件在预检、确认与登记三段共读取约 3 次（10 / 100 档分别 `31 / 301` 次会话，读 `43,219 / 466,175 B`）。结束后源/临时 FD 与字节均归零（匿名临时峰值 `4,021 B`）。
- **边界**：单次暖目录合成测量，不含定时周期等待、变更人工采纳、删除、慢文件系统或跨站点网络。
