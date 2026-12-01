---
title: 调试 WebSocket
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-10-19
---

# How-to：调试 WebSocket

记录现行 WS 端点、开发态连接规则与高频排障方法。完整协议字段见[WebSocket 协议](../reference/ws-protocol)。

## WS 拓扑总览

`apps/api/app/api/v1/ws.py` 无前缀挂载，浏览器 URL 必须为 `/ws/<name>`（**不可加 `/api/v1`**）；生产环境经 `infra/docker/nginx.conf` `/ws/` 反代到 `api:8000`：

| 端点                               | 用途                          | 鉴权（query `token`）| 前端 hook                       |
| ---------------------------------- | ----------------------------- | -------------------- | ------------------------------- |
| `/ws/notifications`                | 单用户通知推送                | JWT                  | `useNotificationSocket.ts`      |
| `/ws/prediction-jobs`              | 全局预标 job 进度（admin）    | JWT + role           | `useGlobalPreannotationJobs.ts` |
| `/ws/projects/{id}/preannotate`    | 单项目预标进度条              | JWT/`ak_` + 项目访问 | `usePreannotation.ts`           |
| `/ws/batches/project/{project_id}` | 项目 batch 状态同步           | JWT/`ak_` + 项目访问 | `useBatchEventsSocket.ts`       |
| `/ws/video-tracker-jobs/{job_id}`  | 视频 tracker 运行与审阅事件   | JWT + task 可见性    | `useVideoTrackerJobs.ts`        |
| `/ws/ml-backend-stats`             | PerfHud 实时指标（admin）     | JWT/`ak_` + role     | `useMLBackendStats.ts`          |

项目作用域频道无 5s 宽限，每帧重验权限；直连排查必须带 `?token=...`。

## 常见问题

### 1. 一直显示「正在连接 /ws/...」，Network 显示 0.0kB / close 1006

- **根因**：Starlette 在 `accept` 前 close（JWT 过期、角色不符或路径写错 `/api/v1/ws/...`），浏览器只看到 1006。
- **定位**：在浏览器 Console 检查 `exp` 并直连 `:8000`：

```js
const token = localStorage.getItem("token");
console.log("exp:", JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).exp, "now:", Math.floor(Date.now() / 1000));
const ws = new WebSocket(`ws://localhost:8000/ws/ml-backend-stats?token=${encodeURIComponent(token)}`);
ws.onopen = () => console.log("OPEN");
ws.onmessage = (e) => console.log("msg:", e.data.slice(0, 200));
ws.onclose = (e) => console.log("CLOSED code=", e.code, "reason=", e.reason);
```

- **修复**：token 过期重登、切 admin 账号或去掉 `/api/v1` 前缀。

### 2. WS 卡在 `CONNECTING` 永不返回

- **根因**：Vite 6 `/ws` 代理在多 hook 并发 upgrade 时偶发 race 卡死。若直连 `:8000` 正常而经 `:3000` 卡死即可确认。
- **规范**：新增 hook 一律复用 `buildWsUrl()`（默认走同源 `/ws` 代理，按 `API_PROXY_TARGET` 转发；仅显式绕过代理时设 `VITE_WS_HOST`）。

### 3. `uvicorn --reload` 改完 `.py` 后卡在 `Waiting for background tasks`

- **根因**：浏览器持有的 WS 长连接阻塞 graceful shutdown。开发命令已带 `--timeout-graceful-shutdown 3` 并关闭 Redis pool；若仍卡住则强杀重启：

```bash
ss -lntp | grep :8000 && kill -9 <pid> && pnpm dev:api
```

### 4. 改完代码但端点 404 或 Worker 未生效

- 开发态 FastAPI 跑宿主机热重载，Celery 跑 Compose bind mount 但**不热重载**：改 worker 后重启对应消费者（`celery-worker` / `celery-worker-maintenance` / `celery-worker-gpu` / `celery-worker-cpu` / `celery-worker-export`）。
- 生产环境需重建镜像：`docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml up -d --build`。

### 5. Beat 发任务但 Worker 不消费（`LLEN celery > 0`）

- **根因**：未在 `task_routes` 声明的任务掉进 Celery 默认队列 `celery`，而默认 worker 订阅 `default,media,cleanup,audit`。`celery_app.py` 已设 `task_default_queue="default"`；用 `redis-cli llen celery` 排查死队列堆积（队列模型见[后端基础设施](../concepts/backend-infrastructure#队列与订阅模型)）。

### 6. asyncpg `cannot perform operation: another operation is in progress`

- **根因**：Celery prefork（`--concurrency > 1`）共享全局 `async_session` engine。
- **修复**：并发 task 创建 per-task engine 并在 `finally` 中 `await engine.dispose()`：

```python
async def _my_async_task():
    engine = create_async_engine(settings.database_url, echo=False)
    SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    try:
        async with SessionLocal() as db:
            ...
    finally:
        await engine.dispose()
```

## 新增 WS 端点检查清单

- **后端**：`/ws/<name>` 无前缀；`accept` 前鉴权失败 close `1008`；长连接不持全局 DB engine。
- **前端**：复用 `buildWsUrl()`；区分 `1008` 鉴权失败与 `1006` 断网；补 URL 派发测试。
- **运维**：确认 `nginx.conf` `/ws/` 带 `Upgrade`/`Connection` 头；改 worker 代码后重启对应消费者。

相关文档：[WebSocket 协议](../reference/ws-protocol) · [前端分层](../concepts/frontend-layers.md) · [PerfHud](../concepts/perfhud.md)
