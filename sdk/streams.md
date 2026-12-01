---
title: 公开事件流与有界监听
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-01
---

# 公开事件流与有界监听

`client.streams` 提供 6 条固定 `/ws` 频道（独立于 HTTP 覆盖计数）。核心包即可离线发现频道，建立连接需 `yoao-sdk[streams]`（CLI 另需 `cli`，TUI 已内置）：

```bash
python -m pip install --no-index --find-links /path/to/verified-wheelhouse 'yoao-sdk[cli,streams]'
yoao streams list --json
yoao streams describe batch-events --json
yoao describe streams.batch_events --json
```

| Python 方法 | WebSocket 路径 | 凭据与范围 |
| --- | --- | --- |
| `notifications()` | `/ws/notifications` | **仅 JWT**；当前用户通知 |
| `preannotation(project_id)` | `/ws/projects/{project_id}/preannotate` | JWT 或 API key；当前项目（**无** 30s ping） |
| `batch_events(project_id)` | `/ws/batches/project/{project_id}` | JWT 或 API key；当前项目 |
| `prediction_jobs()` | `/ws/prediction-jobs` | **仅管理员 JWT**；全局预测进度 |
| `video_tracker(job_id)` | `/ws/video-tracker-jobs/{job_id}` | **仅 JWT**；job 所属任务可见 |
| `ml_stats()` | `/ws/ml-backend-stats` | 管理员 JWT 或 API key（会启用服务端轮询） |

> Token 百分号编码于 query，连接错误与日志不泄露凭据；JWT 专用频道在连接前即拒绝 `ak_` key。除 `preannotation` 外，其余 5 条频道每 30s 发 JSON ping，SDK 自动忽略。SDK 仅建立单次连接，**不自动重连、不刷新 token、不重订阅**；`StreamError` 保留安全的 `close_code`/handshake `status` 与稳定 `code`。

## Python 异步消费

```python
import asyncio
from yoao import Client

async def observe(project_id: str):
    with Client() as client:
        async with asyncio.timeout(30):
            async with client.streams.batch_events(project_id) as events:
                async for event in events:
                    print(event.type, event.batch_id, event.from_status, event.to_status)
                    break

asyncio.run(observe("<project-uuid>"))
```

- 事件模型容忍服务端扩展字段；batch 的 `from`/`to` 映射为 `from_status`/`to_status`（序列化别名保持原字段）；无来源/多来源 tracker 的 `annotation_id` 为 `None`（兼容还原旧服务端字符串 `"None"`）。

## CLI 有界 NDJSON 监听

```bash
yoao streams batch-events "$PROJECT_ID" --max-events 20 --timeout 30
yoao --error-format json streams video-tracker "$JOB_ID" --max-events 10 --timeout 15
```

- 固定每行输出一条 JSON（NDJSON），不使用 `--json`；默认上限 `max-events=20`（范围 1–1000）、`timeout=30`（0.1–3600s）。触达任一边界退出码 `0`（仅表示观察窗结束，**不代表任务完成或事件收齐**）。
- 连接或解码失败退出码 `1`，已输出行保留，结构化 stderr `kind="stream_error"`；消费方须按行解析 stdout。

## 断线恢复与事实来源

Pub/Sub 无 ACK、无重放游标、无交付保证，且权限变化可能静默停推。断线后一律以对应 REST 为准：

- `notifications` → 通知列表与目标资源 API
- `preannotation` / `prediction_jobs` → 持久化 Job / 任务 / 预测（注意 Celery task ID ≠ AsyncJob ID）
- `batch_events` → 项目批次列表（状态事件含 `type/batch_id/from/to/at`；分派事件用 `batch_ids`）
- `video_tracker` → tracker job 与候选 preview（`frame_result` 实例 ID 仅在窗口内有效，不表示已成正式标注）
- `ml_stats` → registry / health

无通用 `subscribe`/`unsubscribe`/`reauth` 协议；部署细节见[WebSocket](/api/guides/websocket)。
