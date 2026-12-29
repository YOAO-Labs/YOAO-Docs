---
title: 格式适配器与主题规范
description: yoao-format-adapter/stdio-v1 与 yoao-theme/v1 轻量扩展协议、安全边界及内置通知渠道说明
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 格式适配器与主题规范

除推理与训练器外，YOAO 通过两种轻量扩展协议接入导入/导出格式转换（`yoao-format-adapter/stdio-v1`）与控制台界面配色主题（`yoao-theme/v1`），并在 `Plugin-SDK` 中提供 Python 模型或 Node.js/CLI 验证工具。

> **外部通知渠道已内置**：组织级通知通道（飞书私信 `feishu_dm`、钉钉企业通知 `dingtalk_dm`、企业微信应用通知 `wecom_dm`，`mode = builtin_org`）与 8 种个人公网 HTTPS 通道（`mode = builtin_personal`）均由 YOAO 核心内置出站驱动直接投递，不再属于插件扩展点或容器部署体系。配置与安全边界见[通知中心](/user-guide/reference/notifications#外部通知渠道)与[审计与通知](/dev/concepts/audit-and-notifications)。

<span id="格式适配器协议" aria-hidden="true"></span>

## 格式适配器协议（`yoao-format-adapter/stdio-v1`）

格式适配器插件采用宿主按作业拉起的短生命周期无网 stdio 子进程（例如官方 [LabelMe JSON 插件](../official/format-adapter/labelme-json)）。插件不监听任何 HTTP 端口，不使用 Bearer 令牌，不声明 `allowed_egress_hosts`，也不绑定 OCI `artifact`。

### 宿主隔离与环境变量

宿主在每次导入或导出作业前核验已安装的不可变插件包摘要（不可变制品默认存储在 `FORMAT_ADAPTER_ARTIFACTS_DIR`，未配置时为 `<PLUGIN_DEPLOY_OPERATIONS_DIR>/format-adapter-artifacts`，由 API 读写、导入导出 Worker 只读挂载），并按插件来源探测跨平台无网隔离后端（`GET /api/v1/admin/format-adapters/environment` 可查询当前探测结果）：

- **官方插件**：依次选择 `official_unshare_net`（Linux 网络命名空间断网）→ `third_party_bwrap`（Linux bubblewrap，自动探测是否挂载 `/proc` 并只读挂载 `/etc/ld.so.cache`）→ `official_macos_sandbox`（macOS Seatbelt 沙箱）→ `official_windows_appcontainer`（Windows AppContainer 低完整性无网沙箱）→ `third_party_runner_container`（在线宿主 Runner 临时容器）；上述隔离后端均不可用时返回 `unavailable` 并拒绝执行，不再降级为无网络隔离的裸进程。
- **第三方插件**：依次选择 `third_party_runner_container` → `third_party_bwrap` → `third_party_macos_sandbox` → `third_party_windows_appcontainer`；全部不可用时返回 `503 format_adapter_isolation_unavailable`，绝不降级为裸进程。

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
