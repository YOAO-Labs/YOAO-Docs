---
title: 只读站点 Agent 与传输 API
audience: [dev, ops, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# 只读站点 Agent 与传输 API

只读站点 Agent（`yoao-storage-agent`）通过出站 HTTPS 连接平台，仅开放本地显式配置的只读目录根。运维部署见[只读站点 Agent 运维指南](/ops/deploy/site-agents)。

## 超管管理端点

仅当前有效 `super_admin` 可调用（API Key 读需 `datasets:read`，写需 `datasets:write`）；响应绝不返回配对码摘要、token 或宿主机绝对路径。

| 端点 | 行为与约束 |
| --- | --- |
| `GET` / `POST /api/v1/site-agents/sites` | 分页列出（`limit` 1–200）/ 创建站点（同名 `409 site_name_conflict`） |
| `GET /api/v1/site-agents/agents` | 按 `site_id`/`agent_id` 分页查心跳、修订、`roots`（≤ 32 个，`^[A-Za-z0-9_-]{1,64}$`）与预算 |
| `POST /api/v1/site-agents/sites/{site_id}/agents` | 注册 Agent 并签发 **10 分钟一次性 `pair_code`**（`Cache-Control: no-store`） |
| `POST /api/v1/site-agents/agents/{agent_id}/drain` | 提交 `{expected_revision, draining}` 暂停/恢复新命令派发 |
| `POST /api/v1/site-agents/agents/{agent_id}/rotate` | 轮换凭据发新 `pair_code`；要求 `draining=true` 且无 `leased`/`received`/`unsettled` 命令 |
| `POST /api/v1/site-agents/agents/{agent_id}/revoke` | 立即撤销身份（停领新命令与传块），保留旧凭据摘要用于接收关闭回执 |
| `POST /api/v1/storage-locations/agent` | 登记 `kind="agent"` 位置；`root_handle` 与 `root_revision` 须匹配当前上报值 |

- **预算与状态**：`limits` 与 `reported_limits` 取较小值生效（`max_concurrency` 1–4 默认 1；`bandwidth_bytes_per_second` 1 KiB/s–1 GiB/s 默认 8 MiB/s；`max_bytes` 1 B–64 MiB 默认 64 MiB）。`state` 依据 60s 心跳窗投影为 `pending`/`online`/`degraded`/`offline`/`revoked`（超时不删样本）。

## Agent 配对与出站传输端点

仅接受 `yoao-storage-agent` 专用 `Authorization: Bearer <agent_token>` + `X-Agent-Protocol: 1` + 耐久 `X-Agent-Session`（拒用户 JWT/API Key）：

| 端点 | 用途 |
| --- | --- |
| `POST /api/v1/site-agents/pair` | 免 Bearer，消费一次性 `pair_code` 换取最长 **30 天**有效的 `agent_token` |
| `POST /api/v1/site-agents/commands/poll` | 上报心跳/根/预算，长轮询最多 **15s** 领一条命令 |
| `POST /api/v1/site-agents/commands/{command_id}/chunks` | 带 `X-Command-Digest`/`X-Chunk-Offset`/`X-Chunk-Sha256` 传 `application/octet-stream` 原图分块 |
| `POST /api/v1/site-agents/commands/{command_id}/result` | 提交结果 JSON（≤ 2 MiB）与本地句柄关闭证据 `closed`；**允许已轮换/撤销/过期凭据提交关闭回执** |

## 命令租约、分块预算与三态确认

- **租约与优先级**：命令最长 **120s**（默认 45–60s，不超凭据有效期）；中心全局 **4 个中继槽位**，优先级 `read(0) > probe/browse(1) > scan(2)`。同 `session_id` 断线重轮询重投原未结清命令，不延长 `expires_at`。
- **分块预算**：Agent 通过 `openat2` 整文件读入本地 stage（上限 **64 MiB**）校验 SHA-256 与读中无变更，按严格递增偏移上传分块（单块 ≤ **256 KiB**，最多 **1024 块**）；同块重传幂等，不同内容返 `409 agent_chunk_replay_conflict`。
- **三态回执与 `closed` 证据**：中心返回 `received`（已持久化待业务消费）/ `applied`（已消费释缓存）/ `rejected`（权限/修订/校验拒绝）。Agent 仅在本地 `closed=true` 且收到匹配终态/拒绝回执后释放 stage；超时未关句柄报 `closed=false`，中心标 `unsettled` 并保留 `StorageOperation` 账本。

相关：[Agent 位置](./storage-locations#agent-位置) · [备用来源](./datasets#引用样本备用来源) · [图片核验读取](./verified-content#图片任务)
