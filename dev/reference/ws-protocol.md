---
title: WebSocket 协议
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-24
---

# WebSocket 协议

平台公开 6 个 WS 频道，全部通过 Redis Pub/Sub 转发。**REST / PostgreSQL 始终是持久真值**，WS 仅作在线刷新提示，不提供可靠队列语义（Jobs 终态的持久边界止于 Notifications publisher）。

实现位置：`apps/api/app/api/v1/ws.py`、`apps/api/app/services/notification.py`、`apps/web/src/hooks/{useNotificationSocket,usePreannotation,useReconnectingWebSocket}.ts`。

## 1. 端点总览

| 频道                    | URL                                           | 鉴权（query `token`）                                            | Redis 频道                                                   | 用途                                               |
| ----------------------- | --------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------- |
| 用户通知                | `/ws/notifications?token=<jwt>`               | JWT                                                              | `notify:{user_id}` (`app.modules.notifications.redis_pubsub`)       | 任务分配、AI/训练/评估终态、导出完成、@提及等      |
| 预标注进度（单项目）    | `/ws/projects/{project_id}/preannotate`       | JWT 或 `ak_` + 项目访问                                          | `project:{project_id}:preannotate`                           | 单次自动预标注逐 batch 进度                        |
| Batch 状态广播          | `/ws/batches/project/{project_id}`            | JWT 或 `ak_` + 项目访问                                          | `project:{project_id}:batch`                                 | 项目级 batch 状态翻转广播                          |
| Prediction Jobs（全局） | `/ws/prediction-jobs?token=<jwt>`             | JWT（`super_admin`/`project_admin`）                             | `global:prediction-jobs`                                     | Topbar 徽章与跨项目 toast（开始/结束/失败三时点）  |
| 视频 tracker job        | `/ws/video-tracker-jobs/{job_id}?token=<jwt>` | JWT + task 可见性                                                | `video-tracker-job:{job_id}`                                 | 单条 tracker job 运行、暂存与决策事件              |
| ML Backend Stats        | `/ws/ml-backend-stats?token=<jwt 或 ak_key>`  | JWT 或 `ak_`（`super_admin`/`project_admin`）                    | `ml-backend-stats:global`                                    | Celery Beat 每 1s 在存在活跃租约时发布健康快照     |

- 浏览器 DEV 连接统一走页面同源 `/ws` 代理（避免 LAN / SSH LocalForward 误连浏览器本机 localhost）。反向代理 / access log 必须对 query `token` 脱敏。
- 共享凭据 helper 在 Session 关闭前返回 `IdentityActorFacts`，保留 JWT 黑名单/代际检查与 API key 使用时间记录；项目/任务访问按各自 SQL 会话重查当前权威。流内撤权在后续每帧投递门禁生效。

## 2. `/ws/notifications`

### 2.1 鉴权与消息格式

- **鉴权**：仅接受 JWT（不接受 `ak_`），经 `IdentityGateway.authenticate` 校验，失败在 `accept` 前 close `1008 Policy Violation`。握手后**逐帧**重验 JWT；普通业务消息还须有可解析通知 ID、确认持久化行属当前用户且重验目标项目权限（仅 `notifications.sync` 豁免行查询）。
- **业务通知事件**（契约 `aap-notification-realtime/v1`，冻结 JSON Schema 位于 `apps/api/app/modules/notifications/realtime_event.schema.json`）：

```json
{
  "id": "<notification_uuid>",
  "type": "task.assigned | task.review_rejected | ai.preannotate_done | training.attempt_succeeded | comment.mention | ...",
  "target_type": "task | project | annotation | training_experiment | ...",
  "target_id": "<uuid>",
  "payload": { ... },
  "created_at": "2026-05-06T08:30:00+00:00"
}
```

`type` 为开放枚举；前端把任意未知 `type` 当作刷新提示、忽略未知 envelope 字段，不根据 `target_type`/`target_id` 自动跳转，仅在用户偏好同时开启 `in_app` 与 `toast` 且标签页可见时弹 toast（1s 内合并、按 ID 去重上限 200 条）。

- **心跳**：每 30s 推 `{"type": "ping"}`（防 nginx/ALB 60s idle 断连），客户端忽略、不触发刷新。
- **同步控制帧**：同账号他端已读/删除/清空/改偏好后在**事务提交后**发布 `{"type": "notifications.sync", "reason": "read" | "deleted" | "preferences"}`。不产 toast；仅 `reason="preferences"` 额外失效 `["notification-preferences", userId]` 并在偏好落地前抑制 toast。

### 2.2 发布时序与断线兜底

1. 普通 `NotificationService.notify()` 默认 `defer_publish=True` 仅写调用方事务，提交后再调 `publish_committed` best-effort 发布（Redis 失败不回滚业务）。
2. 选定通知工作流走 durable outbox/lease 投递（非全局 at-least-once）。
3. 白名单后台作业终态经 `notify_job_terminal` 在调用方事务内同写通知与 outbox，重放沿用同一通知 ID。

WS 终态提示查一次持久行并按连接内 ID 去重；其他通知短暂缺行最多读 4 次（间隔 150ms）。前端 `useNotificationSocket` 挂在 `App.tsx`（跨路由共享），重连/打开时失效 `["notifications"]`，叠加 30s REST 轮询与切回前台补拉。

## 3. `/ws/projects/{project_id}/preannotate`

- **鉴权**：query `token`（JWT 或 `ak_`）+ 项目访问，失败在 `accept` 前 close `1008`。**无 5s 鉴权宽限**，每个受保护 payload 前重验权限。
- **消息**（`app/workers/tasks.py:batch_predict` 每 batch 发布）：

```json
{ "current": 12, "total": 50, "status": "running | completed | error", "error": "string" }
```

- **心跳**：**无心跳**（靠每 batch 推送保活）；若单 batch 推理 > 60s，须将 LB/nginx `proxy_read_timeout` 调至 ≥ 120s。

## 4. `/ws/batches/project/{project_id}`

- **鉴权**：同 §3（JWT 或 `ak_` + 项目访问，无 5s 宽限，逐 payload 重验）。
- **消息**（`BatchService.transition()` / `check_auto_transitions()`）：

```json
{ "type": "batch.status_changed", "batch_id": "<uuid>", "from": "annotating", "to": "reviewing", "at": "2026-10-17T00:00:00Z" }
```

- **心跳**：30s ping。前端收到后失效 `["batches", projectId]`。

## 5. `/ws/prediction-jobs`（全局）

- **鉴权**：JWT + `role in (super_admin, project_admin)`，否则 close `1008`。
- **消息**：`services/prediction_progress.py::publish_progress` 仅在带 `job_meta`（开始/结束/失败三时点）时额外推至 `global:prediction-jobs`：

```json
{ "job_id": "<uuid>", "project_id": "<uuid>", "project_name": "演示项目-A", "status": "running | completed | failed | cancelled", "started_at": "...", "finished_at": "..." }
```

- **心跳**：30s ping。

<span id="6-wsvideo-tracker-jobsjob_id" aria-hidden="true"></span>

## 6. `/ws/video-tracker-jobs/{job_id}`

- **鉴权**：JWT + `task_access.assert_task_visible(db, task, actor_id)`，任一失败 close `1008`。心跳 30s ping。
- **事件序列**（`apps/api/app/services/video_tracking/runner.py`，频道 `video-tracker-job:{job_id}`）：

<ExcalidrawDiagram
  src="/diagrams/dev/reference/video-tracker-ws-flow.svg"
  alt="视频跟踪任务 WebSocket 状态流转：从 job_started 经 processing 的 frame_result 和 job_progress 迭代，至 job_completed、job_failed 或 job_cancelled，完成或有部分结果取消后进入 review，支持 job_partially_reviewed 局部审阅回放与最终 accepted/discarded 决议"
  caption="视频跟踪任务 WebSocket 事件时序与审阅状态机"
/>

| 事件                     | 含义                                                   |
| ------------------------ | ------------------------------------------------------ |
| `job_started`            | tracker 开始处理                                       |
| `job_progress`           | 窗口/帧/检查点进度更新                                 |
| `frame_result`           | 单帧实时结果（实例 ID 可能为窗口局部值）               |
| `job_completed`          | 正常结束，候选已暂存待审，未写标注                     |
| `job_failed`             | 异常终止（带 `error`）                                 |
| `job_cancelled`          | 取消中止（tracking 若已有结果可带部分暂存候选）        |
| `job_partially_reviewed` | HTTP 局部决策已提交，仍有未决候选                      |
| `job_accepted`           | 候选已写入源/新轨迹                                    |
| `job_discarded`          | 候选已丢弃，标注未改                                   |

最终审阅以 `GET /video-tracker-jobs/{job_id}/preview` 为准。旧版文档提到的 `queued / window_progress / window_completed` 在当前实现中不存在。

## 7. `/ws/ml-backend-stats`（推理性能监控）

- **鉴权**：JWT 或 `ak_` + `super_admin`/`project_admin`。逐帧复核。已建立订阅后，凭证失效或角色降权返回 `1008`，不再发受限快照；身份服务暂不可用返回 `1013`，允许稍后重连。心跳 30s ping。
- **订阅租约门控**：连接订阅后在 Redis 注册独立租约（每 10s 续期、TTL 30s，正常断开移除；崩溃靠 TTL 到期）。Celery Beat `publish_ml_backend_stats` 每秒清过期租约，无存活订阅或 Redis 不可读时跳过探活。部署时同时刷新 WS 与 worker 以重建租约（旧整数键已废止）。隔离验收：

```bash
pnpm dev:worktree -- exec --mode test -- sh -c 'cd apps/api && AAP_ML_STATS_ACCEPTANCE=1 .venv/bin/python -m pytest tests/test_ml_stats_presence_live.py'
```

- **消息**：`{"backends": [{"backend_id": "<uuid>", "state": "ok", "node_id": "gpu-east"}], "timestamp": "2026-12-03T06:32:18Z"}`。`backends: []` 是有效的空快照；心跳不算快照。
- `physical_key` 区分端点及认证上下文，不标识机器。`bindings` 保留同一端点的注册名称。可选 `node_id` 是部署内的宿主机标识；缺失或为 `null` 表示未确认。`node_identity_conflict: true` 表示来源冲突，不可通过同卡的其他端点推断归属。
- 仅按已观测的 `gpu_info.device_uuid` 和 `mig_uuid` 归并整卡和分区，不按设备索引、型号或 `physical_device_token` 归并。`host.container_cpu_percent`、`host.container_memory_percent` 和 `gpu_info.process_memory_mb` 属于端点。缺测不是零。详见[推理性能监控](../concepts/perfhud)。

## 8. 前端重连与服务端连接池

- **通用重连**（`useReconnectingWebSocket.ts`）：初始 1s、×2 指数退避至 30s、最多 8 次后置 `failed`（仅 URL/`enabled` 变更重启）。
- **通知重连与刷新**（`useNotificationSocket.ts`）：无限次 1s→30s 退避；收到 `1008` 或 `4001` 时调 `POST /auth/refresh`（由 `refreshing` flag 防打爆 5/min 限流；旧 token 7 天 grace；失败 401 自动登出）。后端关闭码必须为 `WS_1008_POLICY_VIOLATION`（见 [ADR-0011](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0011-websocket-token-reauth.md)）。
- **Redis ConnectionPool**：服务端模块级共享池 `max_connections=200`（多副本时注意 `副本数 × 200 < Redis maxclients`）；shutdown 带 2s 超时 `disconnect(inuse_connections=True)`。

## 9. 扩展新频道清单

1. 在 owner transport 定义 Redis 频道命名。
2. 先确立 SQL 持久化边界与 commit 后发布（普通通知 `defer_publish=True` + `publish_committed`，作业终态 `notify_job_terminal`），严禁提交前发布。
3. WS 端点：**`accept` 前鉴权**（失败 `close(1008)`）、长连接加 `_heartbeat_loop`、复用模块级 `_get_redis_pool()`。
4. 前端 hook 收到事件后失效查询回拉 REST 真值，不把 Pub/Sub payload 当唯一数据源。

Python 与有界 CLI 消费见[SDK 公开事件流](../sdk/streams)（SDK 无浏览器自动 refresh/重连，流内撤权可能静默停投）。
