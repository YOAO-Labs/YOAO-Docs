---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 后端基础设施（容器）

本页对照 `docker-compose.yml` 与 `infra/compose/` 叠加文件，说明各基础设施、后台队列与计算容器的职责与启停方式。开发态默认支持无 Docker 本机直连（`pnpm setup` + `pnpm dev:up`），Compose 模式下 API（`uvicorn`）与 Web（`vite`）跑宿主机，生产容器形态见[部署拓扑](./deployment-topology)与[生产部署](/ops/deploy/docker-compose)。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/backend-infrastructure.svg"
  alt="开发环境宿主应用、默认 Compose 基础设施、Celery worker、可选 ML 后端与监控服务拓扑"
  caption="开发环境基础设施与可选 profile"
/>

## 启停速查

```bash
docker compose up -d                                                                                              # 基础设施 + 8 类 worker + beat（9 个 Celery/Beat 服务共享镜像）
docker compose -f docker-compose.yml -f infra/compose/docker-compose.compact.yml up -d                            # 紧凑并发开发栈
docker compose -f docker-compose.yml -f infra/compose/docker-compose.plugin-deployer.yml up -d                    # 附加宿主机非 root 插件部署器网络与 host-gateway
docker compose --profile monitoring up -d prometheus grafana alertmanager                                         # 监控栈
docker compose down                                                                                               # 停容器保留数据卷
docker compose down -v                                                                                            # 清空全部数据卷（慎用）
```

> 仓库已移除旧静态 `docker-compose.ml*.yml` 与 `docker-compose.training.yml`：推理与训练器插件统一通过插件市场（本机容器、`uv` 源码快照或 SSH 远端节点）或直连插件注册接入（见 [ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md)），独立训练执行器通过 `apps/training-executor` 与 `infra/systemd/yoao-training-executor@.service.in` 运行。

## 核心基础设施与可选服务

- **`postgres`（`postgres:16-alpine`，`:5432`，开发默认 `user / pass / annotation`，卷 `pgdata`）**：业务与在线学习真值主库。常用：`docker compose exec postgres psql -U user -d annotation`、`docker compose exec postgres pg_dump -U user annotation > dump.sql`。
- **`redis`（`redis:7-alpine`，`:6379`，开发纯内存）**：
  - Celery Broker 队列（`default`/`ml`/`ml.cpu`/`media`/`gpu`/`gpu.control`/`export`/`image-pyramid`/`maintenance`/`cleanup`/`audit`/`jobs.recovery`）与 Result Backend（`celery-task-meta-*`）；
  - WS Pub/Sub（`notify:<uid>`、`predict:<pid>`、`video-tracker-job:<jid>`、`ml-backend-stats:global`）；
  - 路由/GPU/限流键（`ml-router:v1:*`、`gpu-arbiter:*`、`ratelimit:*`、`login_fail:<ip>`）。
  - 队列长度检查：`docker compose exec redis redis-cli llen <queue>`。
- **`rustfs`（`docker.io/rustfs/rustfs` `v1.1.0` 固定摘要，`:9000`/`:9001`，默认 `S3_ACCESS_KEY`/`S3_SECRET_KEY` 为 `minioadmin/minioadmin`，卷 `rustfsdata`）**：按专用桶隔离存储（见[对象存储桶布局](../reference/storage-buckets)）。
- **`mailpit`（`:1025`/`:8025`）**：本地邮件沙箱，只收不发（生产移除）。
- **`assets-source`（`infra/compose/docker-compose.assets-source.yml`，内部 `:8767`）**：可选来源与连接管理服务（42 项 Source LOGIN 能力，独立 Fernet key；`ASSETS_SOURCE_URL` 留空走本地，设值后故障不回退）。
- **插件部署器与计算节点**：宿主机非 root 插件部署器通过 `infra/compose/docker-compose.plugin-deployer.yml` 与 `yoao-plugins` 桥接网络协作（API/Worker 绝不挂载 Docker Socket）；推理插件（Grounded-SAM-2、SAM 3、Ultralytics YOLO、ONNXTools、RapidOCR、LibreYOLO）由插件市场按容器/`uv` 或外部直连接入；独立训练执行器 `apps/training-executor` 无暴露端口，OS `flock` 互斥 GPU。
- **监控栈（`profile: monitoring`）**：`prometheus`（`:9090`，保留 14 天，动态发现 `/api/v1/internal/metrics-targets`）、`grafana`（`:3001`，默认 `admin/admin`）、`alertmanager`（`:9093`）。

<span id="队列与订阅模型" aria-hidden="true"></span>

## Celery Worker 队列与订阅矩阵

开发态 `./apps/api:/app` 挂载进全部 Worker/Beat（匿名卷 `/app/.venv`），改 Python 代码后**必须重启对应 Worker 容器**（无热重载，见 [Docker rebuild vs restart](../troubleshooting/docker-rebuild-vs-restart)）。`celery_app.conf` 将 `task_default_queue` 设为 `"default"`（非 Celery 默认 `"celery"`）：

| 容器服务名 | 订阅队列（`-Q`） | 核心职责 |
| :--- | :--- | :--- |
| **`celery-worker`** | `default,media,cleanup,audit` | ML 探活、学习策略/搜索/维护、缩略图/视频抽帧/导入、附件与预览/观测清理、审计与事件批量落库 |
| **`celery-worker-gpu`** | `ml,gpu` | GPU 批量预标注、失败预测重试、视频 AI 追踪 |
| **`celery-worker-cpu`** | `ml.cpu` | CPU 预标注、冻结逐样本评估、主动学习推理选样 |
| **`celery-worker-gpu-control`** | `gpu.control` | 单并发 GPU 显存修复、墓碑回收与 collector 账本对账 |
| **`celery-worker-export`** | `export` | 异步导出打包、在线学习冻结数据集构建物化 |
| **`celery-worker-image-pyramid`** | `image-pyramid` | 超大图金字塔 overview 与多层级 WebP tile |
| **`celery-worker-maintenance`** | `maintenance` | 单并发所有者维护：物化视图刷新、月度分区创建与审计归档 |
| **`celery-worker-jobs-recovery`** | `jobs.recovery` | 启动执行 `app.workers.jobs_dispatch` 预扫并单并发消费持久化作业派发与恢复队列 |

## Volume 与启动顺序

- 核心持久化卷：`pgdata`、`rustfsdata`、`{prometheus,grafana,alertmanager}_data`（模型权重与插件状态存于宿主插件制品缓存/数据目录，不再由根 `docker-compose.yml` 维护静态模型卷）。`down -v` 将清空全部业务数据与监控历史。
- 各底层组件均配 `healthcheck`，Worker 通过 `depends_on: service_healthy` 启动；宿主机刚起 `docker compose up -d` 后若 `uvicorn` 报连库拒绝，等待 `postgres` 健康检查就绪（约 5–10 秒）。

## 相关文档

- [本地开发](../tutorials/local-dev) · [部署拓扑](./deployment-topology) · [运行环境形态](./runtime-environments) · [Inference Protocol v2](/plugins/protocols/inference-v2)
