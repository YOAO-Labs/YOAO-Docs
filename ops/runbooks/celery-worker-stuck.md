---
title: Runbook：Celery Worker 卡死
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# Runbook：Celery Worker 卡死 {#runbook-celery-worker-卡死}

先确认任务所在队列及消费该队列的 worker 服务，再执行只读诊断并按分支恢复。使用自定义 Compose 文件或项目名（如 `yoao-development`、`yoao-production`）时，以下命令均附加对应 `-f` / `-p` 参数；使用无 Docker 宿主机模式（`scripts/ops/yoao-host.py`）时，改用 `pnpm dev:status`、`pnpm dev:logs <service>` 与 `pnpm dev:down && pnpm dev:up` 检查和恢复对应服务。

## 症状 {#症状}

- AI 预标注 Job 停在 `running` 超过 15 分钟
- `docker compose ps` 中某个 celery worker 为 `Exited` / `Restarting`
- 超管失败预测页面无新进展

## 队列与消费服务映射

权威消费关系以 `docker-compose.yml` 中的 `-Q` 参数为准：

| 队列                                   | 消费服务                      | 典型任务                                 |
| -------------------------------------- | ----------------------------- | ---------------------------------------- |
| `default`, `media`, `cleanup`, `audit` | `celery-worker`               | 通用任务、媒体处理、清理、审计、格式导入（含 `bwrap` 沙箱，只读挂 `format_adapter_artifacts`） |
| `maintenance`                          | `celery-worker-maintenance`   | 分区维护、统计刷新                       |
| `gpu.control`                          | `celery-worker-gpu-control`   | GPU repair、tombstone GC、collector 账本 |
| `ml`, `gpu`                            | `celery-worker-gpu`           | GPU 预标注、视频追踪                     |
| `ml.cpu`                               | `celery-worker-cpu`           | CPU 预标注                               |
| `export`                               | `celery-worker-export`        | 导出（含 `bwrap` 沙箱，只读挂 `format_adapter_artifacts`） |
| `image-pyramid`                        | `celery-worker-image-pyramid` | 图像金字塔生成                           |
| `jobs.recovery`                        | `celery-worker-jobs-recovery` | 未确认 Jobs 派发恢复（不消费模型任务）   |

定时任务未触发时同步检查 `celery-beat`。

恢复 Worker 重启后若出现 `Discarding revoked task`，先检查后续的 `recover_job_dispatches` 是否持续成功。过期的轮询消息会被丢弃。若后续轮询也失败，检查 `JOBS_DISPATCH_DATABASE_URL` 和 `JOBS_PUBLICATION_DATABASE_URL` 对应的凭据及其文件挂载。该 Worker 无需通用 `DATABASE_URL`。

只有将自身任务 ID 写入 `async_jobs.celery_task_id` 的任务才应在装饰器上声明 `tracks_async_job=True`，让失败和撤销信号更新业务状态。审计归档属于此类任务，恢复轮询不属于。

## 只读诊断 {#快速诊断}

::: tip 只读检查
以下命令不改变服务状态或队列内容：

```bash
# 1. 查看服务状态
docker compose ps --all celery-worker celery-worker-maintenance celery-worker-gpu-control celery-worker-gpu celery-worker-cpu celery-worker-export celery-worker-image-pyramid celery-worker-jobs-recovery celery-beat

# 2. 查看目标服务日志
docker compose logs --tail=100 <worker-service>

# 3. 查看队列积压
docker compose exec redis redis-cli llen <queue>

# 4. 查看当前执行与已预取任务
docker compose exec <worker-service> celery -A app.workers.celery_app inspect active
docker compose exec <worker-service> celery -A app.workers.celery_app inspect reserved
```

- 队列增长且无消费记录：查 `-Q` 配置、Redis 连通性或 worker 存活状态。
- 有活动任务但无完成记录：转情况 B。
- 仅 `jobs.recovery` 停滞：检查 `celery-worker-jobs-recovery` 与 `celery-beat`；恢复 worker 缺少同库两个独立 LOGIN 会启动失败（普通 worker 不可替代），按[受限 Jobs 账号初始化](../deploy/docker-compose#jobs-recovery-provisioning)核对，切勿删 intent/尝试记录或清队列。
:::

## 存储任务的无进展提示

扫描、预检/登记、容量盘点、迁移清单及复制任务区分「已提交进展」与通用更新时间：仅实际接受目录/页/条目/新结果才推进（心跳、续租、GET 不刷新）；运行中有效记录超 `900s` 无推进才提示核实（首次观测前或历史未知不推断卡死）。

- 核对阶段、单位、最后推进时间及对应队列 `active`/`reserved` 与节点日志；长耗时单页读取、资源等待或 prepare 阶段可能暂时无新记录。
- 严禁仅凭提示强杀任务或删未收尾记录；迁移清单/复制仍须等实际线程、Body、client 与许可收尾。终态不再提示，但不证明源端已停写或可回收对象。
- 历史迁移 `0259`（已并入 `0001` 基线）仅加 nullable 观测列、不回填历史；保留列与证据即可。

## 恢复操作 {#处理步骤}

仅操作与受影响队列匹配的服务，避免重启整组 worker。

### 情况 A：容器已退出 {#情况-a-容器已退出}

::: warning 恢复操作
```bash
docker compose up -d <worker-service>
```
例如 GPU 预标注/视频追踪用 `celery-worker-gpu`，CPU 预标注用 `celery-worker-cpu`。启动后自动认领 pending 任务。
:::

### 情况 B：容器运行但无进展（Worker 卡死） {#情况-b-容器运行但无进展-worker-卡死}

::: warning 恢复操作
```bash
docker compose restart <worker-service>
docker compose logs -f <worker-service>
```
确认日志出现 `ready.` 后按「验证」节确认任务推进。
:::

### 情况 C：代码变更后 Worker 运行旧版本 {#情况-c-代码变更后-worker-运行旧版本}

Celery worker 无热重载，改动后必须重启对应容器：

```bash
docker compose restart <worker-service>
```

只读核对容器文件内签名（需结合重启日志与任务记录确认常驻进程已加载新码）：

```bash
docker compose exec <worker-service> \
  python -c "import inspect, app.workers.tasks as t; print(inspect.signature(t.batch_predict))"
```

### 情况 D：Redis 连接失败 {#情况-d-redis-连接失败}

先只读检查 `docker compose ps redis` 与 `docker compose logs --tail=50 redis`。

::: warning 恢复操作
重启 Redis 会中断 broker 且未持久化消息可能丢失，不可当作清队列手段；确认持久化策略后再执行：

```bash
docker compose restart redis
docker compose restart <worker-service>
```
:::

## 验证

1. `docker compose ps <worker-service>` 运行中。
2. `docker compose logs --tail=100 <worker-service>` 出现 `ready.` 及目标任务的 `received` / `succeeded` / `failed` 记录。
3. `docker compose exec redis redis-cli llen <queue>` 积压下降或归零。
4. Job / 失败预测页任务继续推进；若仍卡滞，保存日志与队列状态升级排查，勿反复重启 Redis。

## 预防措施 {#预防措施}

- 生产配置进程守护（systemd / supervisord）与 `CELERY_TASK_SOFT_TIME_LIMIT`。
- 监控 `celery_queue_length`（见[监控与告警](/ops/observability/)）。

## 相关文档 {#相关文档}

- [AI 预标注流水线](/user-guide/workflows/ai-preannotate-pipeline)
- [失败预测恢复流程](/user-guide/workflows/failed-prediction-recovery)
- [调试 Celery](/dev/how-to/debug-celery)
