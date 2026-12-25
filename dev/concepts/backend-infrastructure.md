---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-17
---

# 后端基础设施（容器）

本页对照 `docker-compose.yml`、ML 插件叠加与 `infra/compose/docker-compose.training.yml`，说明各基础设施、后台队列与计算容器的职责与启停方式。开发态 API（`uvicorn`）与 Web（`vite`）跑宿主机，生产容器形态见[部署拓扑](./deployment-topology)与[生产部署](/ops/deploy/docker-compose)。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/backend-infrastructure.svg"
  alt="开发环境宿主应用、默认 Compose 基础设施、Celery worker、可选 ML 后端与监控服务拓扑"
  caption="开发环境基础设施与可选 profile"
/>

## 启停速查

```bash
docker compose up -d                                                                                              # 基础设施 + 7 类 worker + beat
docker compose -f docker-compose.yml -f docker-compose.ml.yml -f docker-compose.ml-gsam2.yml --profile gpu up -d grounded-sam2-backend
docker compose -f docker-compose.yml -f docker-compose.ml.yml -f docker-compose.ml-yolo.yml --profile gpu-yolo up -d yolo-backend
docker compose --project-directory . -f infra/compose/docker-compose.training.yml --profile training up -d training-executor  # 独立训练执行器
docker compose --profile monitoring up -d prometheus grafana alertmanager                                         # 监控栈
docker compose down                                                                                               # 停容器保留数据卷
docker compose down -v                                                                                            # 清空全部数据卷（慎用）
```

## 核心基础设施与可选服务

- **`postgres`（`postgres:16-alpine`，`:5432`，开发默认 `user / pass / annotation`，卷 `pgdata`）**：业务与在线学习真值主库。常用：`docker exec -it ai-annotation-platform-postgres-1 psql -U user -d annotation`、`pg_dump -U user annotation > dump.sql`。
- **`redis`（`redis:7-alpine`，`:6379`，开发纯内存）**：
  - Celery Broker 队列（`default`/`ml`/`ml.cpu`/`media`/`gpu`/`gpu.control`/`export`/`image-pyramid`/`maintenance`/`cleanup`/`audit`）与 Result Backend（`celery-task-meta-*`）；
  - WS Pub/Sub（`notify:<uid>`、`predict:<pid>`、`video-tracker-job:<jid>`、`ml-backend-stats:global`）；
  - 路由/GPU/限流键（`ml-router:v1:*`、`gpu-arbiter:*`、`ratelimit:*`、`login_fail:<ip>`）。
  - 队列长度检查：`docker exec ai-annotation-platform-redis-1 redis-cli llen <queue>`。
- **`rustfs`（`docker.io/rustfs/rustfs` `v1.1.0`，`:9000`/`:9001`，默认 `minioadmin/minioadmin`，卷 `rustfsdata`）**：按专用桶隔离存储（见[存储桶布局](../reference/storage-buckets)）。
- **`mailpit`（`:1025`/`:8025`）**：本地邮件沙箱，只收不发（生产移除）。
- **`audit-summary`（`infra/compose/docker-compose.experiments.yml`，`127.0.0.1:8091`）**：隔离 Go 实验，无数据库/Redis/S3 凭据，不影响本地 Python 月报。
- **`assets-source`（`infra/compose/docker-compose.assets-source.yml`，内部 `:8767`）**：可选来源与连接管理服务（42 项 Source LOGIN 能力，独立 Fernet key；`ASSETS_SOURCE_URL` 留空走本地，设值后故障不回退）。
- **可选 ML Backend 叠加**：`grounded-sam2-backend`（`:8001`，`gpu`）、`sam3-backend`（`:8002`，`gpu-sam3`）、`yolo-backend`（`:8003`，`gpu-yolo`）、`onnxtools-backend`（`:8004`，`gpu-onnxtools`）、`rapidocr-backend`（`:8005`，`gpu-rapidocr`）；独立训练执行器 `training-executor`（无暴露端口，OS `flock` 互斥 GPU）。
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

## Volume 与启动顺序

- 核心持久化卷：`pgdata`、`rustfsdata`、`gsam2_{checkpoints,hf_cache}`、`sam3_{checkpoints,hf_cache}`、`yolo_checkpoints`、`{prometheus,grafana,alertmanager}_data`。`down -v` 将清空全部业务数据与缓存权重。
- 各底层组件均配 `healthcheck`，Worker 通过 `depends_on: service_healthy` 启动；宿主机刚起 `docker compose up -d` 后若 `uvicorn` 报连库拒绝，等待 `postgres` 健康检查就绪（约 5–10 秒）。

## 相关文档

- [本地开发](../tutorials/local-dev) · [部署拓扑](./deployment-topology) · [运行环境形态](./runtime-environments) · [Inference Protocol v2](/plugins/protocols/inference-v2)
