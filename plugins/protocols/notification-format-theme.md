---
title: 通知渠道、格式适配器与主题规范
description: yoao-notification-channel/v1、yoao-format-adapter/v1 & v2 与 yoao-theme/v1 扩展协议及安全约束
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-16
---

# 通知渠道、格式适配器与主题规范

除推理与训练器外，YOAO 通过三种轻量扩展协议接入通知投递、导入/导出格式转换与控制台界面配色主题。所有扩展协议在 `Plugin-SDK` 中同时提供 Python 模型或 Node.js/CLI 验证工具。

<span id="通知渠道协议" aria-hidden="true"></span>

## 通知渠道协议（`yoao-notification-channel/v1`）

YOAO 外部通知渠道分为两层边界（见 [ADR-0217](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0217-notification-channel-managed-deploy-and-personal-channels.md)）：

- **组织托管插件通道（`mode = 'direct' | 'managed'`）**：作为独立 HTTP 服务部署在受控内网（官方维护[飞书私信](../official/notification-channel/feishu-dm)、[钉钉企业通知](../official/notification-channel/dingtalk-dm)与[企业微信应用通知](../official/notification-channel/wecom-dm)，支持通过 `extension.config_schema` 经宿主机 `plugin-deployer-runner.py` 一键部署加固非特权容器）。平台在通知事件触发或用户验证接收地址时，携带脱敏 5 字段信封调用插件，**不传递用户 JWT、数据库凭据或平台管理密钥**。受管容器部署在队列中以 `NOTIFICATION_CHANNEL_ENCRYPTION_KEY` 加密暂存密钥，Runner 领取时瞬时解密并立即抹除队列密文，最终以 `0400` 只读密钥文件挂载进非特权只读容器。
- **内置个人免部署通道（`mode = 'builtin_personal'`）**：由平台后端直接驱动，零容器部署（内置 8 种官方公网 HTTPS 通道：飞书/钉钉/企业微信群机器人、WxPusher、Server酱、Bark iOS、Slack Incoming Webhook 与自定义 HTTPS Webhook；初始为 `disabled`，需配置 `NOTIFICATION_CHANNEL_ENCRYPTION_KEY` 并由超管启用）。统一走公网 HTTPS IP 绑定传输层，永久阻断私网、回环、云元数据、明文 HTTP、非 443 端口与重定向；自定义公网域名与自建 Bark 受系统白名单 `PERSONAL_NOTIFICATION_EGRESS_HOST_ALLOWLIST` 约束；每用户凭据独立 Fernet 加密存储并按 `(user_id, channel_id)` 独立限流（`next_dispatch_at`）。

### HTTP 端点合同（组织托管插件）

| 端点 | 鉴权 | 请求 / 响应要点 |
| --- | --- | --- |
| `GET /health` | 无 | 返回 HTTP 200（`{"status": "ok"}`） |
| `GET /setup` | Bearer 令牌 | 返回通道元信息、能力（`deliver` / `verify_address`）与收件地址 JSON Schema（`address_schema`） |
| `POST /deliver` | Bearer 令牌 | 接收 `DeliverRequest`，按 `envelope.delivery_id` 做幂等去重，返回 `DeliverResult` |
| `POST /verify-address` | Bearer 令牌 | 接收 `recipient_address` 与渠道配置，向接收方投递验证信息 |

### Python 模型（`yoao_plugin_sdk.notification`）

- `DeliveryEnvelope`：`event_version`（固定 `"1.0"`）、`event`、`delivery_id`、`occurred_at`、`data`（脱敏字典）
- `DeliverRequest`：`protocol_version`（`"yoao-notification-channel/v1"`）、`channel_id`、`envelope`、`recipient_address`、`locale`（默认 `"zh-CN"`）
- `DeliverResult`：`status`（`"delivered"` \| `"retryable"` \| `"permanent"`）、可选 `provider_message_id`、`reason`、`retry_after_seconds`（5..3600 秒）

所有敏感密钥建议通过只读 `*_FILE` 环境变量读取，并用 `verify_bearer_token` 做恒定时间比对。

<span id="格式适配器协议" aria-hidden="true"></span>

## 格式适配器协议（`yoao-format-adapter/v1` 与 `yoao-format-adapter/v2`）

格式适配器插件为受 Bearer 令牌保护的无状态 HTTP 转换服务（例如官方 [LabelMe JSON 插件](../official/format-adapter/labelme-json)），建议在清单中声明 `allowed_egress_hosts: []` 以纯离线沙箱方式运行。平台同时兼容 `yoao-format-adapter/v1` 与 `yoao-format-adapter/v2`，并强制每次请求与响应的 `protocol_version` 一致。

### HTTP 端点合同

| 端点 | 鉴权 | 说明 |
| --- | --- | --- |
| `GET /health` | 无 | 返回 HTTP 200（`{"status": "ok"}`） |
| `GET /setup` | Bearer 令牌 | v1 返回 `format_id`、`adapter_version`、`media_types`、`capabilities` 与共用 `option_schema`；v2 返回 `description`、`group`/`group_label`/`group_description` 及分方向 `import`（`accept`、`options`）与 `export`（`options`、`includes_media`） |
| `POST /import/parse` | Bearer 令牌 | 解析上传或 Base64 内容为标准 `ImportParseResponse`（v2 校验并剔除宿主保留项 `overwrite`） |
| `POST /export/render` | Bearer 令牌 | 将 YOAO 任务列表渲染为目标格式文件内容；v2 可额外返回 `media_layout` 请求宿主嵌入原图 |

### v2 描述符与分方向能力（`yoao-format-adapter/v2`）

- **`GET /setup`**：以分方向 `import`（`accept` 扩展名/MIME 列表、导入 JSON Schema `options`）与 `export`（导出 JSON Schema `options`、可选 `includes_media`）取代 v1 共用的 `option_schema`；支持声明 `group`（外部插件不可使用内置分组 `yolo`、`coco`、`png-mask`、`mot`、`native-json`）、`group_label`、`group_description` 与 `description`。
- **清单一置性**：托管模式或附带 `manifest.json` 注册时，清单声明的 `protocol_version`、`format_id`、`adapter_version`、`manifest_version`、`media_types`、`capabilities`、`group` 及分方向 `import`/`export` 规格须与 `/setup` 一致。
- **向后兼容**：既有 `yoao-format-adapter/v1` 插件继续注册与运行，平台自动将其 `option_schema` 映射到导入与导出方向（`accept` 为空、`group` 为空、不接受 `media_layout`）。

### 导出渲染合同（`POST /export/render`）

平台目前只对图片项目调用导出渲染，每个导出目标调用一次，请求包含本次导出的全部任务（请求体上限 16 MiB，响应上限 32 MiB；v2 会在每个任务对象中附加 `task_id` 供 `media_layout` 引用）：

```json
{
  "protocol_version": "yoao-format-adapter/v2",
  "format_id": "labelme-json",
  "media_type": "image",
  "options": { "include_images": true },
  "classes": ["car"],
  "tasks": [
    {
      "task_id": "11111111-1111-4111-8111-111111111111",
      "file_path": "images/tasks/11111111-1111-4111-8111-111111111111/001.jpg",
      "width": 1920,
      "height": 1080,
      "annotations": [
        {
          "class_name": "car",
          "tool_unit_id": "bbox",
          "geometry": { "type": "bbox", "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4 },
          "source_id": "<annotation UUID>",
          "attributes": {}
        }
      ]
    }
  ]
}
```

- `annotations` 与 `/import/parse` 返回的 `ParsedAnnotation` 同形，几何为归一化坐标；仅在用户勾选携带属性时包含 `attributes`。栅格 Mask 标注不发送。
- `file_path` 与 COCO `file_name` 一致，是导出包内的逻辑图片路径，不含预签名链接或物理对象键。
- **v1 响应**：`{"protocol_version": "yoao-format-adapter/v1", "files": [{"path": "...", "content_base64": "..."}]}`。
- **v2 响应**：`{"protocol_version": "yoao-format-adapter/v2", "files": [...], "media_layout": [{"task_id": "<task UUID>", "path": "images/001.jpg"}]}`。
  - `files` 与 `media_layout` 的 `path` 必须是安全相对路径且在全包范围内大小写不敏感互不重复（含目录前缀冲突、平台保留文件与延迟下载媒体路径）；`media_layout` 中每个 `task_id` 必须属于本次请求任务集合且不可重复，总条目数受 `MAX_EXPORT_FILES`（10,000）与归档配额约束。
  - 平台在写入归档与读取存储前先校验全部路径、文件数与字节/临时磁盘预算，再由宿主从已核验的托管交付副本或引用快照流式写入原图，并将实际嵌入数量记入 `data_contract.json` 的 `format_adapters.<format_id>.embedded_media_files`。

### Python 模型（`yoao_plugin_sdk.format_adapter`）

- **通用与 v1 模型**：`ParsedAnnotation`、`ParsedItem`、`SetupResponseV1`、`ImportParseResponse`、`ExportRenderRequest`、`ExportFile`（提供 `from_bytes` 与 `decoded_bytes`）、`ExportRenderResponse`
- **v2 模型**：`FormatAdapterImportSpecV2`、`FormatAdapterExportSpecV2`、`SetupResponseV2`（别名 `import`/`export`）、`ImportParseResponseV2`、`ExportMediaRef`、`ExportRenderRequestV2`、`ExportRenderResponseV2`（校验唯一 `task_id`、全路径大小写不敏感与目录前缀无冲突及总条目上限）

<span id="声明式主题规范" aria-hidden="true"></span>

## 声明式主题规范（`yoao-theme/v1`）

声明式主题插件不包含可执行代码或运行时进程，仅由 `manifest.json`（`extension_point: "theme"`）和一份语义 CSS Token 文件（如 `tokens.json`）组成。官方维护 4 款明暗双模主题（[GitHub、Gruvbox、Catppuccin、Nord](../official/theme/)），在前端由 `<ActiveThemePluginHost />` 按账号偏好加载，不改动工作台标注类别色。

### 安全与 Token 校验规则

- 顶层至少包含 `light` 或 `dark` 模式之一。
- 每个模式下定义 1 至 256 个 CSS 变量名，变量名必须严格匹配 `--sc-[a-z0-9]+(?:-[a-z0-9]+)*`。
- 每个变量值（去首尾空白后长度 <= 128 字符）仅允许合法颜色字面量（hex、`rgb`/`rgba`/`hsl`/`hsla`/`oklch`）或长度/比例单位（`px`/`rem`/`em`/`%`/`0`）。
- 显式禁止任何 CSS 注入构造：`url(`、`expression(`、`javascript:`、`@import`、`;`、`{`、`}`、`<`、`>`。

本地校验命令：

```sh
yoao-plugin validate ./manifest.json
yoao-plugin-js validate-theme ./tokens.json
```

## 相关页面

- [Extension Manifest v1](./extension-manifest)
- [Plugin-SDK（JS / TypeScript）](../sdk/javascript)
- [Plugin-SDK（Python）](../sdk/python)
