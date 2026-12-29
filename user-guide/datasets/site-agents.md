---
title: 跨网络站点与 Agent
audience: [project_admin, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-21
---

# 跨网络站点与 Agent

面向无公网入站端口的实验室、厂区或专有子网 Linux 服务器，通过远端主动出站只读 Agent 接入原地引用目录（`/storage?tab=agents`）。运维部署见[只读站点 Agent 部署](/ops/deploy/site-agents)，传输协议见[站点 Agent API](/api/guides/site-agents)。

## 安全边界

| 维度 | 约束 |
| --- | --- |
| **网络方向** | 仅远端主动出站 HTTPS 长轮询，无需开放入站或 SSH 端口。 |
| **凭据隔离** | 不存平台 DB/对象存储密钥或全局 API Key；仅持最长 **30 天**有效的专用 Agent 凭据（`0600`）。 |
| **路径脱敏** | 宿主机绝对路径留在站点本地，中心只见 `root_handle`、`root_revision` 与根内相对路径。 |
| **只读能力集** | 仅支持 `probe` / `browse` / `scan` / `read`；无 Shell、无写删、不能作为托管写入目标。 |

## 配对、位置登记与带宽预算

1. 超管在控制台建站点、添加 Agent 并生成**一次性配对 JSON（10 分钟过期，关闭不再回显）**，以 `0600` 保存到远端。
2. 远端先检查配置再消费配对码换取正式凭据并启动服务：

```sh
yoao-storage-agent --config /etc/aap-storage-agent/agent.json --check
yoao-storage-agent --config /etc/aap-storage-agent/agent.json --pairing-file /etc/aap-storage-agent/pairing.json
```

3. Agent 上报受控根后，超管将其登记为受控存储位置并授权数据管理员，随后对位置探测通过即可按[数据来源与增量同步](./sources)接入。
4. **带宽与并发**：中心 `bandwidth_bytes_per_second` 与 Agent 本地配置取较低值生效，原图分块与扫描清单正文共用预算（控制消息不计，重启允许有界首片突发）。

## 传输核验与恢复机制

- **分块校验、扩展大文件读取与 Range 读取**：Agent 本地全量算 SHA-256 后分块上传（每块 ≤ **256 KiB**）；默认单文件上限 **64 MiB**，配置 `max_state_bytes > 256 MiB` 时自动声明 `extended_reads` 能力并按上报上限协商扩展读取（最高 **5 GiB**，满足点云 512 MiB 与视频 5 GiB 接入需求；未升级或未声明能力的旧 Agent 接入大文件模态时会被明确拒绝为 `agent_capability_unsupported`）。中心复核 SHA-256 后交付或写入按需原图缓存；已核验图片与同内容缓存支持单区间 `Range` + 强 ETag `If-Range`。
- **中继与重投恢复**：中心最多同时维持 **4 个**中继槽位，原件读取优先于探测/浏览/扫描。标准命令默认 45 秒（最长 120 秒），扩展大文件读取命令最长支持 600 秒读取 / 900 秒租约；网络丢包时同一耐久会话可重领未过期命令（不延期），已过期命令仅要求回报物理句柄已关闭，不再访问源文件。
- **跨站点备用来源**：在样本检查器绑定另一站点的同 SHA-256 样本并设优先级（数字越小越优先，主源默认 `100`），主站离线时自动回源核验切换。

## 离线降级与身份生命周期

心跳超过 **60 秒**未更新即标为离线（列表读库状态，不逐文件探测）：

- **离线仍可用**：样本列表/元数据、已生成缩略预览、未过期按需完整原图缓存、已冻结训练数据版本。
- **离线明确阻断**：未命中缓存的原图读取与新扫描（返回离线/暂停/过期/撤销/根修订变化原因，绝不标记样本已删）。

超管基于 `expected_revision` 执行三类身份操作：

1. **暂停排空（`drain`）**：停派新命令，等已领命令收尾释放中继。升级或轮换凭据前必须先执行。
2. **轮换凭据（`rotate`）**：仅当处于 `draining` 且无任何 `leased`/`received`/`unsettled` 命令时可用；生成新一次性配对码，保留旧摘要用于核对迟到关闭回执。
3. **撤销身份（`revoke`）**：立即生效，拒绝新领取与在途分块上传，旧凭据仅可回报物理关闭元数据。
