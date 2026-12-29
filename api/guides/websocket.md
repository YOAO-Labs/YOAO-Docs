---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# WebSocket

每个路径绑定一条固定 Redis Pub/Sub 订阅（不在 `/api/v1` 下，**无**通用 `/ws` 入口，不支持 `subscribe`/`unsubscribe`/`reauth`）。完整帧格式见[WebSocket 协议](../../dev/reference/ws-protocol)，SDK 监听见[公开事件流](/sdk/streams)。

## 端点与鉴权

| URL | 鉴权 | 用途 |
| --- | --- | --- |
| `/ws/notifications?token=<jwt>` | JWT | 当前用户通知与异步任务事件 |
| `/ws/projects/{project_id}/preannotate?token=<tok>` | JWT 或 `ak_` API key + 项目访问 | 单项目批量预标进度（**无** 30s ping） |
| `/ws/batches/project/{project_id}?token=<tok>` | JWT 或 `ak_` API key + 项目访问 | 项目批次状态变更 |
| `/ws/prediction-jobs?token=<jwt>` | `super_admin` / `project_admin` JWT | 全局预标摘要 |
| `/ws/video-tracker-jobs/{job_id}?token=<jwt>` | JWT + job 所属任务可见 | 单条视频 tracker 运行与审阅事件 |
| `/ws/ml-backend-stats?token=<tok>` | `super_admin` / `project_admin` JWT 或 API key | 推理端点的全局快照，含可选宿主机标识、GPU/MIG、容器读数和注册绑定 |

- **握手与实时复检**：浏览器通过同源 `ws(s)://<page-host>` 传 query `token`（部署 access log **必须脱敏 `token`**）。个人版或桌面运行时（`YOAO_EDITION=personal` / `YOAO_RUNTIME=desktop`）在握手前强制校验本机 `Origin`/`Host`，拒绝跨站或非回环重绑定连接；握手鉴权失败在 accept 前以 `1008 Policy Violation` 关闭；项目频道**无 5 秒宽限**，每条受保护消息前均按当前权限实时重检，撤权立即停推。
- 性能流在每帧投递前复核权限。已连接时，凭证失效或角色不再允许订阅会以 `1008` 关闭，客户端应清除受限快照；身份服务暂时不可用以 `1013` 关闭，可稍后重连。网络断开不等于撤权。

## 心跳、Payload 兼容与断线恢复

- 除单项目 `preannotate` 外，其余频道每 **30 秒**发 `{"type":"ping"}`（客户端无需回复）。
- 通知 `payload` 保留原样 JSON 值（兼容对象/数组/标量/`null`，写入省略默认 `{}`）。
- Pub/Sub 无交付保证，断线后须回源 REST：`GET /api/v1/notifications`、对应 Job/Prediction API，或视频 tracker 的 `GET /api/v1/tasks/{task_id}/video/tracker-jobs/reviewable` + `/preview`（事件语义见[Video Tracker Jobs](./video-tracker-jobs)与[WS 协议](../../dev/reference/ws-protocol#6-wsvideo-tracker-jobsjob_id)）。
