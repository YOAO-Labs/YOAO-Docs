---
title: 目录原图读取资源基线
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-25
---

# 目录原图读取资源基线

`scripts/benchmark_dataset_read.py` 测量本地目录引用原图经 `GET /api/v1/dataset-items/{item_id}/content` 的完整 SHA-256 核验与 HTTP 传输开销（来源缓存策略 `none`，无持久原图/预览缓存）。补充[目录扫描](./dataset-scan-benchmark)、[工作台分页](./dataset-workbench-benchmark)与[训练准备](./dataset-training-benchmark)基线。

## 运行与清理

仅接受空业务库的独立 `e2e` 环境（不启 Web/Celery；就绪检查用 `/health/db`、`/health/redis`、`/health/minio`，不用要求 Worker 的 `/health`）：

```bash
mkdir -m 700 /tmp/aap-dataset-read
pnpm dev:worktree -- doctor --mode e2e
DEBUG=false LOG_LEVEL=WARNING PYTHONDONTWRITEBYTECODE=1 \
  pnpm dev:worktree -- exec --mode e2e --api-port 18100 --web-port 13100 -- \
  apps/api/.venv/bin/python scripts/benchmark_dataset_read.py \
  --output /tmp/aap-dataset-read/measurement.json
```

辅助单测（无 DB/S3）：

```bash
PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python \
  -m unittest discover -s scripts -p test_benchmark_dataset_read.py -v
```

结束后按 `doctor --mode e2e` 的 `resources.confirmation` 执行 `stop` 与 `destroy`，并删除 `/tmp/aap-dataset-read`。

## 工作负载与本地实测结果

环境：Linux 5.15、ext4、Xeon Gold 6238R（112 逻辑核）、251.5 GiB RAM、Python 3.12.11（非独占主机，OS 暖缓存，API 初始 RSS `372.72 MiB`）。三档真实编码图片（无压缩 PNG / JPEG q90），每档先测首次请求，再按并发 1 / 4 各跑 20 轮（p95 为 nearest-rank，单次延迟不含信号量排队）。

| 图片           | 实际字节   | 首次完整响应（ms） | 每负载 read 次数 | 每负载源字节 |
| -------------- | ---------: | -----------------: | ---------------: | -----------: |
| 1024×768 PNG   |  2,360,909 |             147.90 |              220 |   47,218,180 |
| 1920×1080 JPEG |  1,862,268 |             100.64 |              180 |   37,245,360 |
| 4096×2048 PNG  | 25,175,958 |             317.16 |            1,960 |  503,519,160 |

| 图片           | 并发 | 到响应头 p50／p95（ms） | 完整响应 p50／p95（ms） | 整组墙钟（s） | SQL p50／p95（ms，每次 65 条） | 图片检查 p50／p95（ms） | API CPU（s） | RSS 峰值（MiB） | 匿名临时峰值（MiB） | FD 峰值（文件/目录/临时） |
| -------------- | ---: | ----------------------: | ----------------------: | ------------: | -----------------------------: | ----------------------: | -----------: | --------------: | ------------------: | ------------------------- |
| 1024×768 PNG   |    1 |            67.95／77.61 |            81.56／89.67 |         1.640 |                   15.81／18.95 |              5.57／6.11 |         1.14 |          379.30 |                2.25 | 1/1/1                     |
| 1024×768 PNG   |    4 |          149.54／296.32 |          177.44／317.90 |         1.010 |                  53.26／110.35 |            19.78／29.07 |         1.28 |          390.86 |                9.01 | 3/2/4                     |
| 1920×1080 JPEG |    1 |            87.58／92.61 |           99.24／102.89 |         1.962 |                   17.80／19.93 |            22.79／23.56 |         1.47 |          411.78 |                1.78 | 1/1/1                     |
| 1920×1080 JPEG |    4 |          171.81／186.36 |          200.37／214.49 |         1.020 |                   75.85／81.86 |            25.62／27.58 |         1.39 |          421.32 |                7.10 | 4/4/4                     |
| 4096×2048 PNG  |    1 |          221.36／233.10 |          307.43／318.95 |         6.199 |                   18.97／20.06 |            75.29／77.66 |         4.51 |          444.49 |               24.01 | 1/1/1                     |
| 4096×2048 PNG  |    4 |          339.46／360.50 |          696.96／724.85 |         3.525 |                   72.58／80.10 |          109.86／146.69 |         4.61 |          522.72 |               96.04 | 4/4/4                     |

- **资源收尾与中途断开**：六组结束后源/目录/匿名临时 FD 与临时字节均归零（最终 RSS `396.56 MiB`）。最大档核验后仅接收 `65,536 B` 即断开时，客户端关闭耗时 `1.09 ms`，服务端 `5.57 ms` 完成收尾、FD 归零，随后控制档完整读取 `88.90 ms` 正常恢复。
- **观察与边界**：4 路并发提升总吞吐但拉长单次尾延迟，且单请求固定 65 次 SQL cursor 执行在并发下耗时明显抬升。结果仅覆盖本机暖盘文件系统与同机 TCP，不代表冷盘、S3/SFTP 或跨站点吞吐。
