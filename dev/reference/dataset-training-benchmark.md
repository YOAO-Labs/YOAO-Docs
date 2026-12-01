---
title: 训练准备与重复传输资源基线
audience: [dev, ops]
type: reference
status: draft
last_reviewed: 2026-10-25
---

# 训练准备与重复传输资源基线

`scripts/benchmark_dataset_training.py` 测量托管图片到固定训练包的完整准备链路：JWT HTTP 预检 → 同摘要创建 → 普通账号 Celery 物化打包至 `ready` → 完整直连 S3 读取同一训练包两次（不执行模型训练）。目录扫描、原图读取与增量同步另见[扫描基线](/dev/reference/dataset-scan-benchmark)、[原图读取基线](/dev/reference/dataset-read-benchmark)与[增量同步基线](/dev/reference/dataset-sync-benchmark)。

## 复现与清理

仅接受当前工作树归属、业务表与九桶均为空的 `test` 模式（子 API/Worker 核验非 DB/schema/表 owner，不重置已有数据）：

```sh
mkdir -m 700 /tmp/training-benchmark-private
pnpm dev:worktree -- exec --mode test -- env DEBUG=false LOG_LEVEL=WARNING \
  PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python \
  scripts/benchmark_dataset_training.py \
  --sizes 1000 --output /tmp/training-benchmark-private/report.json
```

- 未传 `--sizes` 默认依次测 `1000` 与 `10000`（`--sizes 8` 用于小规模校准，自定义范围 `2–10000`）；每阶段默认超时 `14400s`（`--phase-timeout-seconds`）。报告以 `0600` 原子更新并记录源码指纹（运行期代码变更即判无效）。
- 结束后脚本停止自建 API/Worker 与临时目录（失败保留 ≤ 64 KiB 私有日志）；基础资源按 `doctor --mode test` 的 `resources.confirmation` 销毁。工作树隔离见[工作树环境](/dev/how-to/worktree-environments)。

## 夹具与指标口径

- **夹具**：每档在独立 Project/Dataset 写入三种尺寸（32×24、256×192、1024×768）重复内容真实 PNG，经 `register_item_asset` 登记并建标注任务（夹具准备时间单列）；运行后核对精确 Task 成员、split、图片 SHA/尺寸、bbox 标签、全部 ZIP 成员摘要且原件与业务行不变。
- **观测口径**：HTTP 预检/创建与 Worker 构建（`prerun`→`postrun`）分别采集服务端 wall/CPU、SQLAlchemy cursor 条数/耗时与上下文内 S3 正文读取字节（不含独立 SDK Transfer 上传线程）；每 0.5s 采样 API/Worker RSS 与临时目录；两次包读取直连本机 MinIO 预签名 URL（不经 Vite 代理或节点缓存）。

## 本地实测结果

- **8 样本校准**：预检 `1.043 s`、创建 `1.271 s`、Worker `5.371 s`，两次完整读取 `5,802 B` 训练包（19 ZIP 成员）。
- **1,000 样本档**（非独占主机，夹具准备 `98.532 s` 单列；10,000 样本档未纳入本轮基线）：

| 阶段       | 耗时（s） | CPU（s） | SQL 条数／执行时间（s） | 上下文内读取正文（B） |
| ---------- | --------: | -------: | ----------------------- | --------------------: |
| 预检       |   103.697 |   70.605 | 94,030／20.235          |             1,566,860 |
| 创建       |   121.527 |   84.239 | 127,084／26.900         |             1,566,860 |
| Worker构建 |   966.099 |  439.644 | 99,235／264.675         |             3,709,056 |

- 最终包 `575,336 B`（2,003 ZIP 成员），两次完整 HTTP 读取耗时 `29.48 / 26.96 ms`。API 峰值 RSS `447.05 MiB`，Worker `264.96 MiB`，构建期临时目录峰值 `2,145,681 B`、收尾匿名临时字节归零。
- **瓶颈结论**：千档主要耗时集中在预检/创建与 Worker 准备阶段（大量 SQL 与物化），同机两次小包读取耗时极低；本基线为合成暖存储读数，不代表自然大图或跨站点网络。
