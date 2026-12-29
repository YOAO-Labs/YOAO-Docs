---
title: LabelMe JSON 格式适配器插件
description: yoao.format.labelme-json 的 stdio-v1 流式双向转换规则、一键启用、分方向选项、原图嵌入与本地验证
audience: [super_admin, dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# LabelMe JSON 格式适配器插件

`yoao.format.labelme-json`（源码位于 `YOAO-Plugins/plugins/format-adapter/labelme-json/`，插件 ID `yoao.format.labelme-json`，格式 ID `labelme-json`，版本 `3.0.0`）是零第三方 npm 依赖的 Node.js（`>=20`）原生 ESM 格式适配器，实现 `yoao-format-adapter/stdio-v1` 协议与 `yoao-extension-manifest/v1` 清单规范。

插件由 YOAO 宿主按作业拉起为无网短生命周期本地隔离 stdio 沙箱（Linux `unshare`/`bwrap`、macOS Seatbelt、Windows AppContainer 或在线 Runner 容器，隔离不可用时拒绝降级为裸进程），无需 Docker 镜像、常驻 HTTP 服务、端口或 Bearer 令牌，也不持有平台凭据。

## 清单与转换能力

- **扩展点与协议**：`format_adapter`（`yoao-format-adapter/stdio-v1`）
- **启动入口**：`["node", "src/main.mjs"]`
- **UI 分组**：`group: "labelme"`（`group_label: "LabelMe"`）
- **能力列表**：`import`、`export`
- **支持媒体类型**：`image`
- **几何转换与流式能力**：
  - `import`（`accept: [".json", ".ndjson"]`）：以有界内存流式解析单个 LabelMe JSON 对象、JSON 对象数组（`[{...}, {...}]`）及 NDJSON 文件，支持超过 `32 MiB` 的大型标注文件（受平台输入上限 `256 MiB` 约束）。将 LabelMe `rectangle`（2 点）转为 YOAO `bbox`，`polygon`（至少 3 点）转为 YOAO `polygon`，归一化坐标至 `[0, 1]` 并应用显式标签映射。
  - `export`：逐任务流式将 YOAO 的 `bbox` 与 `polygon` 标注渲染为 LabelMe JSON 文件（`"version": "5.0.0"`、`"imageData": null`），不在内存中缓存全量导出任务。小于等于 `256 KiB` 的文件以 UTF-8 `file` 帧输出，大于 `256 KiB` 的文件按 `256 KiB` 原始字节分片为 Base64 `file_chunk` 帧输出，支持超过 `32 MiB` 的导出结果。
- **分方向选项 Schema**：
  - 导入选项（`import.options`）：`ignore_unsupported_shapes`（布尔值，默认 `true`），跳过除 `rectangle` 与 `polygon` 外的图形并返回告警；设为 `false` 时直接报错拒绝（仅在标注导入向导展示）。
  - 导出选项（`export.options`）：`include_images`（布尔值，默认 `false`），开启后为带 `task_id` 的任务输出目标路径为 `images/<stem>.<ext>` 的 `media_ref` 帧，并将对应 JSON 中的 `imagePath` 设为该相对路径，便于 LabelMe 桌面端直接打开图像（仅在导出弹窗与数据管理器选任务导出展示）。

## 启用方式

无需构建镜像或配置外部地址。超级管理员在**插件市场**（`/plugins`）找到官方 **LabelMe JSON** 卡片后点击**一键启用**（对应 `POST /api/v1/admin/format-adapters/official/yoao.format.labelme-json/enable`），若运行环境无本地同级插件仓库，平台直接从已同步官方目录拉取固定提交源码并校验摘要、固化只读不可变制品至 `FORMAT_ADAPTER_ARTIFACTS_DIR` 后启用 `labelme-json`。启用后，图片项目的导入向导与导出弹窗即可直接选择该格式。

## Stdio 协议与本地验证

宿主通过 `stdin` / `stdout` 交换 NDJSON 帧，所有诊断日志仅写入 `stderr`。

| 操作 | `stdin` 帧 | `stdout` 帧 |
| --- | --- | --- |
| `parse_import` | `meta`（含 `YOAO_FORMAT_INPUT_DIR` 内的 `input_handle`）、`end` | 流式 `item` 帧、`end`（`{"summary":{"item_count":N}}`） |
| `render_export` | `meta`、流式 `task` 帧、`end` | 流式 `media_ref` 与 `file` / `file_chunk` 帧、`end`（`{"summary":{"file_count":F,"media_ref_count":M}}`） |

在本地命令行可直接通过 stdio 或 CLI 探针验证：

```sh
cd plugins/format-adapter/labelme-json

# 1. 运行内置单测
node --test test/plugin.test.mjs

# 2. 使用 Plugin-SDK CLI 执行 stdio-v1 全链路探针检查
yoao-plugin format check .

# 3. 手动发送单次 parse_import NDJSON 请求
YOAO_FORMAT_INPUT_DIR=/path/to/input-dir \
YOAO_FORMAT_OUTPUT_DIR=/path/to/output-dir \
YOAO_FORMAT_PACKAGE_DIR="$(pwd)" \
node src/main.mjs <<'EOF'
{"type":"meta","protocol_version":"yoao-format-adapter/stdio-v1","operation":"parse_import","format_id":"labelme-json","media_type":"image","input_handle":"sample.json","mapping":{},"options":{}}
{"type":"end"}
EOF
```

## 环境变量

| 环境变量 | 必填 | 说明 |
| --- | --- | --- |
| `YOAO_FORMAT_INPUT_DIR` | `parse_import` 必填 | 宿主暂存导入文件的只读根目录，`input_handle` 必须安全解析到该目录之内 |
| `YOAO_FORMAT_OUTPUT_DIR` | 否 | 宿主分配的输出临时目录 |
| `YOAO_FORMAT_PACKAGE_DIR` | 否 | 插件包只读安装目录 |

## 相关页面

- [格式适配器与主题规范](../../protocols/notification-format-theme#格式适配器协议)
- [数据导出格式](/user-guide/reference/export-formats)
