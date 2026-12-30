---
title: Extension Manifest v1
description: yoao-extension-manifest/v1 通用扩展清单字段结构、严格 JSON 校验与各扩展点差异
audience: [dev, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# Extension Manifest v1

`yoao-extension-manifest/v1` 是 YOAO 所有扩展点插件（推理、训练器、格式适配器、主题）统一使用的单清单规范（文件名固定为 `manifest.json`；旧 `yoao-plugin.json` 与扁平清单均已移除并被严格拒绝），用于声明元信息、能力范围、入口命令、资源配额与安全边界。在本地可用 `yoao-plugin validate <path>` 或 `yoao-plugin-js validate <path>` 校验。

## 顶层结构与严格解析约束

解析阶段采用严格 JSON 约束：文件 UTF-8 编码体积上限 **65,536 字节（64 KiB）**，禁止重复键，禁止 `NaN` / `Infinity` 等非有限数值，且未知顶层字段与 `source_tier`（必须由平台管理员在注册阶段赋予）一概拒绝。

| 顶层字段 | 必填 | 类型与校验约束 | 说明 |
| --- | --- | --- | --- |
| `manifest_schema` | 是 | 固定 `"yoao-extension-manifest/v1"` | 清单 Schema 标识 |
| `extension_point` | 是 | `"inference"` \| `"trainer"` \| `"format_adapter"` \| `"theme"` | 扩展点类型 |
| `plugin_id` | 是 | ASCII 标识（匹配 `^[a-z0-9]+(?:[._-][a-z0-9]+)*$`，1..128 字符） | 全局唯一插件标识 |
| `version` | 是 | 可打印文本（1..128 字符） | 插件发布版本号 |
| `display_name` | 否 | 可打印文本（1..64 字符） | 控制台展示名称 |
| `description` | 否 | 可打印文本（1..280 字符） | 插件功能简述 |
| `homepage` | 否 | 公网 `https://` URL（<= 255 ASCII 字符） | 禁止 loopback、内网 IP、数字 IP 与内嵌凭据 |
| `publisher` | 是 | 可打印文本（1..255 字符） | 发布组织或作者 |
| `license` | 是 | 可打印文本（1..255 字符） | SPDX 标识或明确许可名称 |
| `protocol_version` | 是 | 须与 `extension_point` 严格对应 | 见下表映射关系 |
| `entrypoint` | 条件 | 字符串数组（1..64 项）；`theme` 可省略，推理 `direct` 模式可选，`format_adapter`、`trainer` 及推理 `container`/`uv_venv` 模式必填 | 首项不可为 shell（如 `sh`/`bash`），禁止 `python -c` |
| `capabilities` | 是 | 非空去重数组（1..16 项），限对应扩展点允许词表 | 声明插件能力 |
| `resource` | 条件 | `{"memory_mb": <int 16..65536>}`；`theme`、`format_adapter` 与 `direct` 推理可选 | 进程或容器内存限制 |
| `extension` | 否 | JSON 对象 | 扩展点专属元数据，见下文 |
| `icon` | 否 | 规范包内相对路径（仅 `.png` / `.webp` / `.svg`，<= 128 字符，禁止绝对路径、URL、路径穿越与符号链接越界） | 随包/制品交付的品牌图标（原始字节 <= 64 KiB），由平台清洗并按内容 SHA-256 托管为 `/api/v1/plugins/icons/{sha256}.{ext}`；不按目录 `icon.*` 文件名猜测 |
| `ui` | 否 | 仅 `extension_point == "inference"` 且非 `direct` 模式允许声明；含 `panels[]`（<= 4）与 `rpc_methods[]`（<= 16） | 工作台只读声明式面板与受控任务级 RPC 声明，安装时冻结、升级时对比授权差异 |
| `artifact` | 否 | 含 `@sha256:[0-9a-f]{64}` 的 OCI 引用 | 仅由管理员绑定镜像摘要时使用；`direct`/`uv_venv` 推理与 `format_adapter` 禁止携带 |

## 扩展点与能力映射

| `extension_point` | 强制 `protocol_version` | 允许的 `capabilities` |
| --- | --- | --- |
| `inference` | `"yoao-inference/v2"` | 必须包含 `inference`；另可选 `detection`、`segmentation`、`interactive`、`video_tracking`、`ocr`、`classification`、`obb`、`pose`、`doc_layout`、`managed_models`、`managed_evaluation`（注：`managed_evaluation` 依赖 `managed_models`） |
| `trainer` | `"yoao-trainer/v1"` | `train`、`evaluate`、`preview`、`export_weights` |
| `format_adapter` | `"yoao-format-adapter/stdio-v1"` | `import`、`export` |
| `theme` | `"yoao-theme/v1"` | `light`、`dark`（官方目录同步与双模主题同时放行 `theme.light`、`theme.dark`、`wcag-aa`） |

## 各扩展点 `extension` 字段要求

### 1. `inference`（`InferenceExtensionV1`）

- `execution_mode`（必填，不设隐式默认值）：`"container"`、`"direct"` 或 `"uv_venv"`。`container` 模式必须同时提供 `entrypoint`、`resource.memory_mb` 与 `asset_manifest_sha256`（64 位小写十六进制 SHA-256）；`uv_venv` 模式必须提供 `entrypoint` 与 `lockfile_sha256`，且不得绑定 OCI `artifact`。
- `models`（非空数组，最多 128 项）：每项包含 `id`、`task`（`detect`/`segment`/`classify`/`pose`/`obb`/`ocr`/`doc_layout`/`tracker`/`interactive_seg`）、`is_interactive`、`supported_prompts`、`supported_inputs`、`supported_geometric_outputs`。
- `pools`（非空对象，最多 128 项）：每项为 `{"cap": <正整数>}`。
- `compute`：`{"device": "cpu" | "cuda" | "mps", "gpu_memory_mb": <int>}`。CPU 和 MPS 模式要求 `gpu_memory_mb == 0`；`container` 与 `uv_venv` 的 CUDA 模式均要求 `gpu_memory_mb > 0`。容器不支持 MPS。
- `managed_model_compatibility`：必须与 `"managed_models"` 能力声明严格一致（存在该能力时列表非空且 `runtime_device` 取 `"cpu" | "cuda" | "mps"` 并匹配 `compute.device`）。
- **多目标源码交付（`runtime_targets`）**：在 `extension.runtime_targets[]`（最多 64 项，按 `(execution_mode, os, arch, device)` 唯一）中逐项声明 `execution_mode`（`container` / `uv_venv`）、`os`、`arch`、`device`（`cpu` / `cuda` / `mps`；`container` 禁止 `mps` 与 `weight_plan`）和 `entrypoint`，不再接受推理插件预构建包产物字段。每个 CUDA 目标都要单独填写正整数 `gpu_memory_mb`，不继承 `compute.gpu_memory_mb`。CPU 和 MPS 目标填 `0` 或省略。
  - 按需声明 `resource`、`system_dependencies`、`models` 和 uv 的 `extras`（如 `["cpu"]` 或 `["cuda"]`）。若覆盖 `capabilities`，请同时检查 `managed_model_compatibility`：目标设备与默认设备不同时，不继承默认设备的兼容性列表。
  - uv 目标可以声明自己的 `weight_plan`（须覆盖该目标声明的全部 `models[].id`），也可以共用 `extension.weight_plan`（不能同时声明 `weight_plan` 与 `weights`）。目标的 `asset_manifest_sha256` 应匹配实际使用的权重计划摘要。例如 RapidOCR 的顶层摘要标识容器内的资产清单，与共用权重计划的摘要不同，需在 uv 目标中填写权重计划摘要，不能照抄容器摘要。
  - 在同目录的 `pyproject.toml` 中声明依赖和兼容的 Python 版本，并提交 `uv.lock`。部署器选定目标后生成运行清单，从固定源码快照执行 `uv sync --locked`。
- **权重声明与许可（`weights` / `weight_plan`）**：权重文件声明含 `id`、`path`、`size_bytes`、`sha256`、`license`、`redistributable`、`auth_scope`、`license_terms`、`source_url`、`acquisition_instructions`（`unverified` / `restricted` / `proprietary` 许可必须声明 `redistributable: false`），安装服务与按需授权下载权重严格分离。
- **工作台声明式面板、只读 RPC 与受控提案（顶层 `ui`）**：仅对受管推理安装（`container` / `uv_venv`）开放，无冻结安装声明的 `direct` 服务不可暴露面板，实时 `/setup` 不能覆盖已冻结的方法或面板清单：
  - `panels[]`（1..4 项）：每项包含唯一单段标识 `id`、不超过 32 字的 `title`、`slot: "workbench.inspector"`、`renderer: "declarative"`、`view_protocol: "yoao-ui-view/v1"`、非空 `contexts`（仅限 `annotate:image`、`annotate:video`、`review:image`、`review:video`）、只读方法列表 `methods`、可选写提案方法列表 `proposal_methods`（必须与 `methods` 严格互不相交）以及归属只读 `methods` 的 `initial_method`。
  - `rpc_methods[]`（1..16 项）：每项包含唯一单段方法名 `name`、`0 < timeout_ms <= 15000` 与有界 `input_schema`（禁止外部 `$ref` 与任意未约束 `data`）；按显式意图区分为只读视图方法（`read_only: true`、`output_kind: "ui_view"`、`view_protocol: "yoao-ui-view/v1"`）和受控提案方法（`read_only: false`、`output_kind: "proposal_bundle"`、`proposal_protocol: "yoao-ui-proposal/v1"`）。
  - **输入约束**：数组和嵌套对象在面板表单中按 JSON 编辑，提交时保留原类型。字符串的 `pattern` 最长 128 个字符，默认匹配子串；如需匹配整个值，使用 `^` 和 `$`。平台不支持前后查找或反向引用，包含这类表达式的清单无法通过校验。
  - **兼容性与冻结审批**：安装预检核对渲染器、视图协议、提案协议与方法输出类型，遇到未知协议、渲染器或缺少宿主能力时列明缺项并拒绝安装，不静默删字段放行。更新检查逐项对比面板、上下文、只读与写提案方法及输入范围差异；新增面板、新增写提案方法或扩大权限时暂停自动更新并要求重新核准，候选实例在探活与固定样本推理外须通过经 Inference 执行的合成只读 UI 试运行；批准切流后旧会话未确认预览全部失效。
  - **声明式视图协议（`yoao-ui-view/v1`）与提案协议（`yoao-ui-proposal/v1`）**：视图响应为闭合的 8 种节点（`section`、`kv_list`、`table`、`metric_row`、`form`、`action_bar`、`alert`、`markdown`），最大嵌套深度 4、总节点数不超过 200、单次请求与响应各限 256 KiB；视图动作仅允许 `focus_annotation`、`seek_frame` 与指向本面板只读方法的 `invoke_rpc`，严禁承载提交指令或触发提案。提案响应为闭合联合体 `propose_candidates`（1..500 个唯一 ID 的归一化 `[0,1]` 矩形/多边形候选，禁止混装及自报/伪造原生 Mask RLE 回执）或 `patch_selected_attributes`（仅含当前选中标注 ID、原始 `expected_version` 与允许编辑的属性差异，禁止系统与几何字段），必须原样回显宿主生成的 `request_id` 与 `source_revision`。

### 2. `trainer` / `format_adapter` / `theme`

- `trainer`：包含 `framework_id`、`framework_version`、可选 `requires_gpu`、`supported_tasks`、`supported_dataset_contracts`，并可在 `extension` 中发布 `python_version`、`lockfile`、`lockfile_sha256` 与 `target_artifacts`（官方示例见 `YOAO-Plugins/plugins/trainer/ultralytics-yolo/manifest.json`）。
- `format_adapter`：协议固定为 `"yoao-format-adapter/stdio-v1"`，顶层 `entrypoint` 必填、`resource` 可选、禁止携带 `artifact`。`extension` 包含 `format_id`、`adapter_version`、`manifest_version`、`media_types`、可选 `group`/`group_label`/`group_description` 与分方向 `import`（`accept`、`options`）/`export`（`options`、`includes_media`）；声明 `import` 或 `export` 子块时 `capabilities` 须包含对应能力，禁止声明 `allowed_egress_hosts`。
- `theme`：包含 `tokens_file`（指向通过 `--sc-*` 校验的 JSON 文件）、可选 `theme_id`、`modes`（如 `["light", "dark"]`）与 `accent_preview`（明暗预览色）。

## 双语插件文档目录约定

官方与第三方仓库插件推荐将介绍文档与安装配置文档拆分并提供中英双语版本：

- `README.md` / `README.zh-CN.md`：插件定位、能力边界与接口概览。
- `INSTALL.md` / `INSTALL.zh-CN.md`：前置条件、部署方式、权重清单与环境变量参考。

插件市场远端目录同步（`POST /api/v1/plugins/catalog/sync`）与 URL 预检（`POST /api/v1/plugins/inspect-url`）自动发现上述文档并在详情页提供中英文切换与站内相对链接跳转。

## 容器镜像标签约定

构建生产 OCI 镜像时，须在 Dockerfile 中以单行紧凑 JSON 声明与 `manifest.json` 字节一致的镜像标签，方便 `yoao plugins inspect-image` 读取校验；声明了 `icon` 的镜像同时在 `LABEL io.yoao.plugin.icon` 写入图标原始字节的 Base64 并随包打包对应图标文件：

```dockerfile
LABEL io.yoao.plugin.manifest='{"manifest_schema":"yoao-extension-manifest/v1",...,"icon":"icon.svg"}'
LABEL io.yoao.plugin.icon='<base64-of-icon-bytes>'
```

平台侧通过禁用 DTD 与外部实体的 XML 解析器对 SVG 执行元素/属性白名单清洗（拒绝脚本、事件处理器、样式、`foreignObject`、`image`、外链与 `url()`），对 PNG/WebP 校验魔数、结构与后缀一致性（<= 64 KiB），并以清洗后响应字节的 SHA-256 托管于 `GET /api/v1/plugins/icons/{sha256}.{ext}`（`Cache-Control: public, max-age=31536000, immutable`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; sandbox`）。各域安装记录按制品身份持久化 `icon_url`，不随最新目录漂移；无包文件的直连推理实例统一回退分类图标。
