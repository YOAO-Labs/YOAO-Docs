---
title: 只读站点 Agent
audience: [ops, dev]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 只读站点 Agent

只读站点 Agent（`yoao-storage-agent`）让中心无法入站的数据服务器主动通过出站 HTTPS 接入平台，仅开放管理员选定的只读根（无 shell、无写回/删除，来源绝对路径仅留本地，平台只见根 handle 与相对路径）。支持受控根登记、目录扫描、预检确认、完整原图快照、单区间 Range 与引用图片同内容显式备用来源。

用户操作见[跨网络站点与 Agent](/user-guide/datasets/site-agents)，接口契约见[只读站点 Agent 与传输 API](/api/guides/site-agents)。

## 配置校验与配对前置

- 配置与凭据文件权限须为运行用户所有的 `0600`，状态目录为独立 `0700` 目录，与只读来源根分离（容器部署时来源根须只读挂载）。
- 中心地址必须为 HTTPS origin（私有 CA 可配置 `ca_file`）。安装与配置格式见主仓库 `apps/storage-agent/README.md`。

```sh
yoao-storage-agent --config /etc/aap-storage-agent/agent.json --check
```

`--check` 仅输出协议版本、根 handle 与预算，不配对中心、不验证目录可读。

## 恢复语义与资源边界

- **读取与关闭**：先完整读取、算摘要并复核来源再分块上传，单块上限 `256 KiB`。默认单文件上限 `64 MiB`；当本地配置 `max_state_bytes > 256 MiB` 时，Agent 自动在心跳 `reported_limits.capabilities` 声明 `extended_reads`，有效单文件上限为 `min(5 GiB, max_state_bytes // 2)`（由命令创建、轮询接收、本地执行与结果验收四处全程协商，未声明该能力的旧 Agent 接入点云/视频等大文件时会明确返回 `agent_capability_unsupported`）。中心最多 `4` 个并发中继预算，原件读取优先于探测/浏览/扫描。读超时不等于物理句柄已关闭——关闭未决期间停领新任务，本地保留关闭证据等待对账。
- **三态确认与限流**：本地完成、中心收到、业务已确认独立记录；仅当身份与摘要匹配的终态确认返回后才释放待确认 stage。授权过期不再发分块，中心接收时复验期限。带宽取中心签发值与本地上限的较小值（原图分块与目录/结果正文共用，控制消息不计；重启允许有界首片突发）。
- Agent 的只读原语、协议与中心配对可分别运行[站点 Agent 专项测试](/dev/how-to/run-specialized-tests#数据集、存储迁移与只读站点-agent-测试)。部署后用配置的 HTTPS 与只读挂载验证一次根探测和读取。

## 中心接入顺序

中心需安装本地共享包 `yoao-site-storage`（含受控只读原语与站点 Agent 线协议；Agent 独立 venv 仅需安装 `./packages/site-storage` 与 `./apps/storage-agent`）。历史迁移 `0265`–`0267`（`sites`/`agent_registrations`/`agent_credentials`、`site_agent_commands`、`dataset_reference_replicas`）已并入当前 `0001` 基线，新库直接运行 `alembic upgrade head` 即可，随后按部署方式刷新 API 与 Celery Worker。

1. **创建站点与 Agent**：超管（JWT 或含 `datasets:write` 的 API Key）调 `POST /api/v1/site-agents/sites`（`name`、可选 `region`），再调 `/sites/{site_id}/agents`（`name`、可选 `limits`）取得一次性配对码（10 分钟有效、单次消费，中心仅存摘要）。
2. **本地配对**：保存私有配对文件并运行 `--pairing-file`，换取最长 30 天有效的 Agent 专用身份凭据。
3. **启动与核验心跳**：启动 Agent 发起长轮询，通过 `GET /api/v1/site-agents/agents` 确认心跳、根 handle、修订与本地预算。
4. **登记位置**：调 `POST /api/v1/storage-locations/agent`（`agent_id`、`root_handle`、`root_revision`、`relative_path`、名称、用途与缓存策略），随后沿既有探测/浏览/扫描/预检/确认登记链路接入。

**约束**：Agent 不支持位置写入、删除或预签名，不可作平台新写入目标。原图在中心完整校验 SHA 与图片格式后才进入快照与授权链路；Agent 图片的扫描条目、已登记样本与任务 content 端点（及同内容完整缓存）支持单区间 Range + 强 ETag `If-Range`，非 Agent 图片端点仍拒绝 Range。

## 身份生命周期与命令租约

管理接口位于 `/api/v1/site-agents`（仅 `super_admin`）：

- `POST /agents/{id}/drain`（`expected_revision`、`draining`）：暂停新派发，保留已领取命令收尾与中继释放。
- `POST /agents/{id}/rotate`（`expected_revision`）：要求已 drain 且无 `leased`/`received`/`unsettled` 命令。
- `POST /agents/{id}/revoke`（`expected_revision`）：立即拒绝新任务与分块上传；旧凭据摘要保留，仅允许向已有命令的结果端点上报物理关闭元数据。
- 心跳超 `60s` 显示离线（不删除既有样本）；标准命令默认签发 `45s`、最长 `120s`，协商通过 `extended_reads` 的大文件读取命令最长支持 `600s` 读时限与 `900s` 租约，同一耐久 `session` 丢失轮询响应时可重领原命令且不延长授权（已过期命令仅重投以回报关闭，不重读来源）。

## 兼容升级

当前协议固定为 v1（无跨版本协商）；正常升级保留身份、凭据、根修订、状态目录与日志，禁止删除状态目录绕过未结清任务。

1. 中心暂停该 Agent 新派发并停止其受监督进程；用**旧程序**和原配置执行 `yoao-storage-agent --config /etc/aap-storage-agent/agent.json --drain` 处理待确认结果（同一状态目录禁跑双进程）。
2. 确认所有已领取命令物理关闭且中心终态已确认（`received` 仍须等待最终确认）。
3. 在 Agent 独立 venv 同步升级 `yoao-site-storage`、`yoao-storage-agent`；中心升级 API/Worker 并确认数据库处于当前迁移头。
4. 原配置执行 `--check` 后启动新程序，确认心跳、根 handle/修订与预算后恢复派发，并实测位置探测与一张已登记原图读取。

### 中心中继命名切换

1. 停止新探测/扫描/原图读取，暂停派发并等待 `site_agent_commands` 无在途命令、未关闭租约或未释放中继；核对旧 Agent 本地日志（失联/TTL 到期/Redis 空键不证明物理关闭）。
2. 停旧 API/Worker 准入与连接池，在实际 Redis DB 对 `aap:site-agent:relay:*` 做只读 `SCAN`；残留键按原命令沿旧 owner 清理，严禁复制或批量删键（未结清时迁移拒绝）。
3. 放行后由新中心以 `yoao:site-agent:relay:<command_id>` 完成一次分块、回读、业务确认与精确删除。

## 离线展示与显式备用来源

- **离线展示**：列表从数据库批量呈现站点/Agent 名称、状态（离线/暂停/过期/撤销/根修订变更）与最后心跳，不逐张探测；同内容完整缓存仍按当前业务权限提供读取，既有冻结版本不受影响。
- **显式备用来源**：将第二站点目录接入同一数据集后，管理员可在引用样本检查器关联同内容图片并设显式优先级（不复制文件、不合并样本、不自动测距）；读取时校验主来源业务权限、备用来源身份/根修订/维护状态及内容一致性。当前仅支持引用图片。
