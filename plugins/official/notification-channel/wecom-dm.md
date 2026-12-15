---
title: 企业微信应用通知渠道插件
description: yoao-wecom-dm 通知渠道插件的能力接口、userid 绑定、个人微信直收配置与环境变量
audience: [super_admin, dev]
type: reference
status: stable
last_reviewed: 2026-12-15
---

# 企业微信应用通知渠道插件

`yoao-wecom-dm`（源码位于 `YOAO-Plugins/plugins/notification-channel/wecom-dm/`，插件 ID `yoao-wecom-dm`，通道 ID `wecom_dm`，版本 `1.0.0`）是零第三方 npm 依赖的 Node.js（`>=20`）原生 ESM 插件，实现 `yoao-notification-channel/v1` 协议与 `yoao-extension-manifest/v1` 清单规范。

插件接收 YOAO 平台投递的脱敏 5 字段事件信封，通过企业微信自建应用向绑定成员的 `userid` 发送 `textcard` 卡片或 `text` 文本消息。企业开启官方「微信插件」后，成员无需安装企业微信客户端，即可在个人微信中直接接收通知。插件不接触平台数据库、用户 JWT、平台管理凭据或用户列表。

## 清单与安全边界

- **扩展点**：`notification_channel`（协议 `yoao-notification-channel/v1`）
- **能力列表**：`deliver`、`verify_address`
- **收件地址 Schema**：`{"userid": "ZhangSan"}`（1 至 64 个字符，不含空白、`|`、控制字符或 `@all`）
- **配置 Schema（`config_schema`）**：`corp_id`、`agent_id`、`corp_secret`（只读密钥文件注入）、可选 `public_base_url`
- **允许出站主机**：`qyapi.weixin.qq.com`
- **资源声明**：`memory_mb: 128`（非 root 用户 `USER node`，只读根文件系统）

| HTTP 端点 | 鉴权 | 说明 |
| --- | --- | --- |
| `GET /health` | 无 | 存活检查，返回 `{"status": "ok"}` |
| `GET /setup` | Bearer 令牌 | 返回通道元信息、能力列表与 `address_schema` |
| `POST /deliver` | Bearer 令牌 | 发送 `textcard` 或 `text` 消息，内置基于 `delivery_id` 的内存幂等去重 |
| `POST /verify-address` | Bearer 令牌 | 发送地址验证消息确认成员的 `userid` |

## 前置条件与个人微信直收

1. 在企业微信管理后台「我的企业」记录企业 ID（`CorpID`）。
2. 在「应用管理 → 自建 → 创建应用」新建自建应用并配置目标可见范围，记录数字 `AgentId` 与应用 `Secret`。
3. 将插件部署主机的出口 IP 加入应用的**企业可信 IP** 白名单。
4. 如需成员在个人微信直接接收消息，在管理后台「我的企业 → 微信插件」生成邀请关注二维码让成员扫码关注，并开启**允许在微信中接收通知**。
5. 在通讯录成员详情中确认成员账号 `UserID`。

### 方式一：插件市场一键容器部署（推荐）

已配置 `NOTIFICATION_CHANNEL_ENCRYPTION_KEY` 与宿主机部署器（`scripts/ops/plugin-deployer-runner.py`）的实例，可由超级管理员在插件市场选择 `yoao-wecom-dm`，填写 `corp_id`、`agent_id`、`corp_secret` 与 `public_base_url` 后一键拉起加固非特权容器。Runner 自动生成随机 `YOAO_CHANNEL_AUTH_TOKEN`，以 `0400` 只读文件注入 `YOAO_CHANNEL_AUTH_TOKEN_FILE` 与 `WECOM_CORP_SECRET_FILE`，完成 `/health` 探测后自动注册 `wecom_dm`。

### 方式二：手动运行或受限容器部署

::: code-group

```sh [Node.js 直接运行]
cd plugins/notification-channel/wecom-dm
YOAO_CHANNEL_HOST=0.0.0.0 \
YOAO_CHANNEL_PORT=8090 \
YOAO_CHANNEL_AUTH_TOKEN="replace-with-strong-random-token" \
WECOM_CORP_ID="wwxxxxxxxxxxxxxxxx" \
WECOM_AGENT_ID="1000002" \
WECOM_CORP_SECRET="xxxxxxxxxxxxxxxx" \
YOAO_PUBLIC_BASE_URL="https://yoao.example.com" \
node src/server.mjs
```

```sh [受限容器运行]
docker build -t yoao-wecom-dm:1.0.0 plugins/notification-channel/wecom-dm
docker run -d \
  --name yoao-wecom-dm \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 128m \
  --user 1000:1000 \
  -p 127.0.0.1:8090:8090 \
  -e YOAO_CHANNEL_AUTH_TOKEN="replace-with-strong-random-token" \
  -e WECOM_CORP_ID="wwxxxxxxxxxxxxxxxx" \
  -e WECOM_AGENT_ID="1000002" \
  -e WECOM_CORP_SECRET="xxxxxxxxxxxxxxxx" \
  -e YOAO_PUBLIC_BASE_URL="https://yoao.example.com" \
  yoao-wecom-dm:1.0.0
```

:::

手动部署后在插件市场或 `/api/v1/admin/notification-channels` 登记插件地址与 Bearer 令牌并启用 `wecom_dm`，成员即可在插件市场「我的接收与订阅」绑定并验证企业微信 `userid`。

## 环境变量

密钥类变量支持直接传值或通过 `*_FILE` 指定只读凭据文件（每组二选一，不可同时设置）。

| 环境变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `YOAO_CHANNEL_HOST` | 否 | `127.0.0.1`（镜像 `0.0.0.0`） | HTTP 监听地址 |
| `YOAO_CHANNEL_PORT` | 否 | `8090` | HTTP 监听端口（`0` 至 `65535`） |
| `YOAO_CHANNEL_AUTH_TOKEN` / `*_FILE` | 是 | 无 | YOAO 平台调用本插件的 Bearer 密钥 |
| `WECOM_CORP_ID` / `*_FILE` | 是 | 无 | 企业微信企业 CorpID |
| `WECOM_AGENT_ID` | 是 | 无 | 企业微信自建应用数字 AgentId |
| `WECOM_CORP_SECRET` / `*_FILE` | 是 | 无 | 企业微信自建应用 Secret |
| `WECOM_API_BASE` | 否 | `https://qyapi.weixin.qq.com` | 企业微信 API 基址 |
| `YOAO_PUBLIC_BASE_URL` | 否 | 空 | YOAO 外部访问基址，用于生成 `textcard` 跳转链接（留空自动降级为纯文本 `text` 消息） |
| `WECOM_HTTP_TIMEOUT_MS` | 否 | `8000` | 单次投递共享的企业微信上游总超时（毫秒，`500` 至 `9000`） |
| `WECOM_DEDUP_TTL_MS` | 否 | `86400000` | 内存 `delivery_id` 幂等缓存保留毫秒数（`1000` 至 `604800000`） |
| `WECOM_DEDUP_MAX_ENTRIES` | 否 | `10000` | 内存幂等缓存最大条目数（`10` 至 `100000`） |

## 相关页面

- [通知渠道、格式与主题规范](../../protocols/notification-format-theme)
- [通知中心与个人订阅偏好](/user-guide/reference/notifications)
