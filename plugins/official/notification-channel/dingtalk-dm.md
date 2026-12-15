---
title: 钉钉企业通知渠道插件
description: yoao-dingtalk-dm 通知渠道插件的能力接口、user_id 绑定规范、一键容器部署与环境变量
audience: [super_admin, dev]
type: reference
status: stable
last_reviewed: 2026-12-15
---

# 钉钉企业通知渠道插件

`yoao-dingtalk-dm`（源码位于 `YOAO-Plugins/plugins/notification-channel/dingtalk-dm/`，插件 ID `yoao-dingtalk-dm`，通道 ID `dingtalk_dm`，版本 `1.0.0`）是零第三方 npm 依赖的 Node.js（`>=20`）原生 ESM 插件，实现 `yoao-notification-channel/v1` 协议与 `yoao-extension-manifest/v1` 清单规范。

插件接收 YOAO 平台投递的脱敏 5 字段事件信封，使用自身保管的钉钉企业内部应用机器人凭据，向绑定成员的员工 `user_id` 发送 ActionCard 或 Markdown 单聊卡片消息。插件不接触平台数据库、用户 JWT、平台管理凭据或用户列表。

## 清单与安全边界

- **扩展点**：`notification_channel`（协议 `yoao-notification-channel/v1`）
- **能力列表**：`deliver`、`verify_address`
- **收件地址 Schema**：`{"user_id": "manager1234"}`（1 至 128 个字符，不含空白、控制字符或额外属性）
- **配置 Schema（`config_schema`）**：`app_key`、`app_secret`（只读密钥文件注入）、`robot_code`、可选 `public_base_url`
- **允许出站主机**：`api.dingtalk.com`
- **资源声明**：`memory_mb: 128`（非 root 用户 `USER node`，只读根文件系统）

| HTTP 端点 | 鉴权 | 说明 |
| --- | --- | --- |
| `GET /health` | 无 | 存活检查，返回 `{"status": "ok"}` |
| `GET /setup` | Bearer 令牌 | 返回通道元信息、能力列表与 `address_schema` |
| `POST /deliver` | Bearer 令牌 | 发送 ActionCard 或 Markdown 消息，内置基于 `delivery_id` 的内存幂等去重 |
| `POST /verify-address` | Bearer 令牌 | 发送地址验证消息确认成员的 `user_id` |

## 前置条件与部署

1. 在钉钉开放平台创建企业内部应用并开启**机器人**能力，发布应用版本使目标组织成员可见。
2. 在**权限管理**中开通 `qyapi_robot_sendmsg`（企业机器人单聊消息发送）接口权限。
3. 记录应用的 `AppKey`、`AppSecret` 与 `RobotCode`（通常与 `AppKey` 一致），并在钉钉管理后台通讯录成员详情中确认成员员工 `user_id`。

### 方式一：插件市场一键容器部署（推荐）

已配置 `NOTIFICATION_CHANNEL_ENCRYPTION_KEY` 与宿主机部署器（`scripts/ops/plugin-deployer-runner.py`）的实例，可由超级管理员在插件市场选择 `yoao-dingtalk-dm`，填写 `app_key`、`app_secret`、`robot_code` 与 `public_base_url` 后一键拉起加固非特权容器。Runner 自动生成随机 `YOAO_CHANNEL_AUTH_TOKEN`，以 `0400` 只读文件注入 `YOAO_CHANNEL_AUTH_TOKEN_FILE` 与 `DINGTALK_APP_SECRET_FILE`，完成 `/health` 探测后自动注册 `dingtalk_dm`。

### 方式二：手动运行或受限容器部署

::: code-group

```sh [Node.js 直接运行]
cd plugins/notification-channel/dingtalk-dm
YOAO_CHANNEL_HOST=0.0.0.0 \
YOAO_CHANNEL_PORT=8090 \
YOAO_CHANNEL_AUTH_TOKEN="replace-with-strong-random-token" \
DINGTALK_APP_KEY="dingxxxxxxxxxxxx" \
DINGTALK_APP_SECRET="xxxxxxxxxxxxxxxx" \
DINGTALK_ROBOT_CODE="dingxxxxxxxxxxxx" \
YOAO_PUBLIC_BASE_URL="https://yoao.example.com" \
node src/server.mjs
```

```sh [受限容器运行]
docker build -t yoao-dingtalk-dm:1.0.0 plugins/notification-channel/dingtalk-dm
docker run -d \
  --name yoao-dingtalk-dm \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 128m \
  --user 1000:1000 \
  -p 127.0.0.1:8090:8090 \
  -e YOAO_CHANNEL_AUTH_TOKEN="replace-with-strong-random-token" \
  -e DINGTALK_APP_KEY="dingxxxxxxxxxxxx" \
  -e DINGTALK_APP_SECRET="xxxxxxxxxxxxxxxx" \
  -e DINGTALK_ROBOT_CODE="dingxxxxxxxxxxxx" \
  -e YOAO_PUBLIC_BASE_URL="https://yoao.example.com" \
  yoao-dingtalk-dm:1.0.0
```

:::

手动部署后在插件市场或 `/api/v1/admin/notification-channels` 登记插件地址与 Bearer 令牌并启用 `dingtalk_dm`，成员即可在插件市场「我的接收与订阅」绑定并验证钉钉员工 `user_id`。

## 环境变量

密钥类变量支持直接传值或通过 `*_FILE` 指定只读凭据文件（每组二选一，不可同时设置）。

| 环境变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `YOAO_CHANNEL_HOST` | 否 | `127.0.0.1`（镜像 `0.0.0.0`） | HTTP 监听地址 |
| `YOAO_CHANNEL_PORT` | 否 | `8090` | HTTP 监听端口（`0` 至 `65535`） |
| `YOAO_CHANNEL_AUTH_TOKEN` / `*_FILE` | 是 | 无 | YOAO 平台调用本插件的 Bearer 密钥 |
| `DINGTALK_APP_KEY` / `*_FILE` | 是 | 无 | 钉钉企业内部应用 AppKey |
| `DINGTALK_APP_SECRET` / `*_FILE` | 是 | 无 | 钉钉企业内部应用 AppSecret |
| `DINGTALK_ROBOT_CODE` / `*_FILE` | 是 | 无 | 钉钉应用机器人 RobotCode |
| `DINGTALK_API_BASE` | 否 | `https://api.dingtalk.com` | 钉钉开放平台 API 基址 |
| `YOAO_PUBLIC_BASE_URL` | 否 | 空 | YOAO 外部访问基址，用于生成 ActionCard 跳转链接 |
| `DINGTALK_HTTP_TIMEOUT_MS` | 否 | `8000` | 单次投递共享的钉钉上游总超时（毫秒，`500` 至 `9000`） |
| `DINGTALK_DEDUP_TTL_MS` | 否 | `86400000` | 内存 `delivery_id` 幂等缓存保留毫秒数（`1000` 至 `604800000`） |
| `DINGTALK_DEDUP_MAX_ENTRIES` | 否 | `10000` | 内存幂等缓存最大条目数（`10` 至 `100000`） |

## 相关页面

- [通知渠道、格式与主题规范](../../protocols/notification-format-theme)
- [通知中心与个人订阅偏好](/user-guide/reference/notifications)
