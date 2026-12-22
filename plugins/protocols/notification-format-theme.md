---
title: 通知渠道、格式适配器与主题规范
description: yoao-notification-channel/v1、yoao-format-adapter/stdio-v1 与 yoao-theme/v1 扩展协议及安全约束
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-22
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

## 格式适配器协议（`yoao-format-adapter/stdio-v1`）

格式适配器插件采用宿主按作业拉起的短生命周期无网 stdio 子进程（例如官方 [LabelMe JSON 插件](../official/format-adapter/labelme-json)）。插件不监听任何 HTTP 端口，不使用 Bearer 令牌，不声明 `allowed_egress_hosts`，也不绑定 OCI `artifact`。

### 宿主隔离与环境变量

宿主在每次导入或导出作业前核验已安装的不可变插件包摘要，并按插件来源应用无网隔离环境：

- **官方插件**：优先使用 `official_unshare_net`（Linux 网络命名空间断网），宿主不支持 `unshare` 时回退为 `official_restricted_subprocess`（受限环境变量与资源上限）。
- **第三方插件**：必须运行在在线宿主 Runner 容器隔离（`third_party_runner_container`）或本机 bubblewrap 沙箱（`third_party_bwrap`）内；两者均不可用时宿主拒绝执行，不降级为裸进程。

宿主以干净环境变量启动子进程，并注入以下协议变量：

| 环境变量 | 权限与用途 |
| --- | --- |
| `YOAO_FORMAT_PROTOCOL` | 固定为 `"yoao-format-adapter/stdio-v1"` |
| `YOAO_FORMAT_INPUT_DIR` | 宿主暂存输入文件的只读目录（`parse_import` 必填；`input_handle` 与 `media_handle` 必须安全解析到该目录之内） |
| `YOAO_FORMAT_OUTPUT_DIR` | 宿主分配的输出临时目录（可选，供 `file_handle` 帧写入大文件） |
| `YOAO_FORMAT_PACKAGE_DIR` | 不可变插件包的只读安装目录 |

### NDJSON 帧约定与输出隔离

- `stdin` 与 `stdout` 仅承载 UTF-8 编码的换行分隔 JSON（NDJSON）帧，单条记录上限 `4 MiB`（`MAX_STDIO_RECORD_BYTES`），拒绝空行与非有限数值（`NaN`、`Infinity`）。
- 所有诊断日志与调试输出必须写入 `stderr`（宿主截断保留前 `64 KiB`）；向 `stdout` 写入非协议文本会触发协议错误并终止作业。
- 发生业务或协议错误时，进程向 `stdout` 写入 `{"type":"error","code":"...","message":"..."}`，向 `stderr` 输出诊断详情，并以非零退出码结束。
- 导出或导入过程中缺少终态 `end` 帧、存在未闭合的 `file_chunk` 流或进程非零退出时，宿主原子丢弃本次暂存输出，不发布残缺结果。

### 导入解析（`operation: "parse_import"`）

宿主先向 `stdin` 写入一条 `meta` 帧与一条 `end` 帧，再从 `stdout` 流式读取 `item` 帧直至 `end` 帧：

| 方向 | 帧类型 | 关键字段与约束 |
| --- | --- | --- |
| `stdin` | `meta` | `protocol_version`（`"yoao-format-adapter/stdio-v1"`）、`operation: "parse_import"`、`format_id`、`media_type`、`staged_sha256`、`input_handle`（相对 `YOAO_FORMAT_INPUT_DIR`）、`input_size_bytes`（上限 `256 MiB`）、`mapping`、`options` |
| `stdin` | `end` | `{"type":"end"}`，标志输入元数据结束 |
| `stdout` | `item` | `{"type":"item","item":{...}}`，`item` 对应 `ParsedItem`（`media_path`、`width`、`height`、`losses`、`warnings`、`annotations`、`mask_objects`），单次上限 `10,000` 条（`MAX_PARSED_ITEMS`） |
| `stdout` | `end` | `{"type":"end","summary":{"item_count":N}}`，`item_count` 须与已输出 `item` 数量一致 |

### 导出渲染（`operation: "render_export"`）

平台当前对图片项目调用格式适配器导出，宿主通过 `stdin` 逐任务流式写入任务数据，不再受单次 HTTP 请求体或响应体大小限制：

```json
{"type":"meta","protocol_version":"yoao-format-adapter/stdio-v1","operation":"render_export","format_id":"labelme-json","media_type":"image","options":{"include_images":true},"classes":["car"]}
{"type":"task","task":{"task_id":"11111111-1111-4111-8111-111111111111","display_id":"T-1","file_path":"images/tasks/11111111-1111-4111-8111-111111111111/001.jpg","width":1920,"height":1080,"media_handle":null,"annotations":[{"class_name":"car","tool_unit_id":"bbox","geometry":{"type":"bbox","x":0.1,"y":0.2,"w":0.3,"h":0.4},"source_id":"<annotation UUID>","attributes":{}}],"mask_objects":{}}}
{"type":"end"}
```

- `annotations` 与导入侧 `ParsedAnnotation` 同形，坐标归一化至 `[0, 1]`；仅在用户勾选携带属性时填充 `attributes`。栅格 Mask 标注不发送给格式插件。
- `file_path` 与 COCO `file_name` 一致，为导出包内逻辑图片路径，不含预签名链接或物理对象键。

插件向 `stdout` 流式输出导出文件与可选媒体引用，最后输出 `end` 帧：

| `stdout` 帧类型 | 字段与约束 |
| --- | --- |
| `file` | `path`（安全相对路径）、`encoding`（`"utf-8"` 或 `"base64"`）、`content`（字符串）；适合小于等于 `256 KiB` 的单文件 |
| `file_chunk` | `path`、`seq`（从 `0` 开始连续递增整数）、`encoding`（`"base64"` 或 `"utf-8"`）、`data`、`eof`（布尔）；用于流式分片大文件，须按单文件闭合后再结束 |
| `file_handle` | `path`（导出目标路径）、`handle`（位于 `YOAO_FORMAT_OUTPUT_DIR` 内的安全相对路径，禁止符号链接穿越） |
| `media_ref` | `task_id`（必须属于本次导出且不可重复）、`export_path`（包内安全相对路径）；请求宿主从已核验原件流式嵌入原图，实际嵌入数记入 `data_contract.json` 的 `format_adapters.<format_id>.embedded_media_files` |
| `end` | `{"type":"end","summary":{"file_count":F,"media_ref_count":M}}` |
| `error` | `{"type":"error","code":"...","message":"..."}`，随后非零退出 |

宿主对全部输出路径执行大小写不敏感查重与目录前缀冲突检查（覆盖平台保留文件与延迟下载媒体路径），总条目上限 `10,000`（`MAX_EXPORT_FILES` / `MAX_EXPORT_MEDIA_LAYOUT`），导出总字节上限 `512 MiB`（`MAX_EXPORT_TOTAL_BYTES`），默认超时 `120` 秒。

### 清单能力与分组规则

- 插件在 `manifest.json` 中声明 `protocol_version: "yoao-format-adapter/stdio-v1"`、必填 `entrypoint`、能力列表（`import` / `export`）以及 `extension` 下的 `format_id`、`adapter_version`、`manifest_version`、`media_types`、可选 `group` / `group_label` / `group_description` 与分方向 `import`（`accept`、`options`）/`export`（`options`、`includes_media`）。
- 外部插件不可使用内置格式 ID 或内置分组（`yolo`、`coco`、`png-mask`、`mot`、`native-json`）；选项 Schema 最多 8 个标量字段（`string`、`integer`、`boolean`），禁止使用宿主保留键 `overwrite`。

### Python SDK（`yoao_plugin_sdk.format_adapter`）

Python 插件可直接调用 `run_stdio_adapter(parse_import=..., render_export=...)` 接管 NDJSON 帧读写、输入路径限制、分片输出（默认 `256 KiB`）与结构化错误转换。处理函数执行期间，SDK 自动将 Python `sys.stdout` 重定向至 `stderr`，防止意外的 `print` 破坏协议帧：

```python
from yoao_plugin_sdk.format_adapter import (
    ExportContext,
    ExportFile,
    ImportContext,
    ParsedItem,
    run_stdio_adapter,
)

def parse_import(ctx: ImportContext):
    raw = ctx.input_path.read_text(encoding="utf-8")
    ...
    yield ParsedItem(media_path="images/001.jpg", annotations=[])

def render_export(ctx: ExportContext):
    for task in ctx.tasks:
        yield ExportFile(path=f"{task.task_id}.json", content="{}")

if __name__ == "__main__":
    raise SystemExit(run_stdio_adapter(parse_import=parse_import, render_export=render_export))
```

常用导出符号包括 `run_stdio_adapter`、`resolve_confined_path`、`StdioAdapterError`、`ImportContext`、`ExportContext`、`FormatAdapterImportSpec`、`FormatAdapterExportSpec`、`ParsedAnnotation`、`ParsedItem`、`ExportTaskRecord`、`ExportFile`（提供 `from_bytes` 与 `content_bytes`）和 `ExportMediaRef`。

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
