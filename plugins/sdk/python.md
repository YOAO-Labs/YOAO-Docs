---
title: Python SDK 参考（yoao-plugin-sdk）
description: yoao-plugin-sdk 的模块架构、6 个可选 extra、安装方式与扩展点协议模型参考
audience: [dev]
type: reference
status: stable
last_reviewed: 2027-01-01
---

# Python SDK 参考（`yoao-plugin-sdk`）

`yoao-plugin-sdk`（源码位于 `YOAO/packages/plugin-sdk-python/`，要求 Python `>=3.10`）为四个扩展点提供统一清单模型、鉴权辅助、协议校验与共享运行时组件。下方的包版本、依赖列表与 CLI 子命令由脚本从 `YOAO` 主仓源码提取生成。

<!-- plugin-sdk-python:start -->

## 包信息与可选依赖（extras）

- **包名**：`yoao-plugin-sdk`（当前版本 `0.5.0`，Python `>=3.10`，License：MIT）
- **基础依赖**：仅 `pydantic>=2.5`，不锁定 PyTorch、TorchVision 或 OpenCV 版本
- **CLI 入口**：`yoao-plugin = "yoao_plugin_sdk.cli:main"`（基础命令：`version`、`validate`、`init`、`format check`、`trainer check`；推理 extra 增加 `dev`、`check`、`build`）

| Extra | 运行时依赖 | 适用场景与主要命名空间 |
| --- | --- | --- |
| 基础包（无 extra） | `pydantic>=2.5` | `yoao_plugin_sdk.{manifest,auth,cli,inference,trainer,format_adapter}` |
| `[inference-runtime]` | `yoao-sdk[protocol]>=0.22.0,<0.25`, `httpx>=0.27`, `fastapi>=0.110`, `cryptography>=43.0.0`, `pillow>=10.0` | `yoao_plugin_sdk.inference.runtime`（LRU 池、追踪会话、受管 GPU 生命周期、`plugin_service`） |
| `[inference]` | `yoao-sdk[protocol]>=0.22.0,<0.25`, `httpx>=0.27`, `fastapi>=0.115`, `cryptography>=43.0.0`, `pillow>=10.0`, `uvicorn>=0.30` | `DetectionProvider` / `create_detection_app` 作者接口与 `dev` / `check` / `build` 命令 |
| `[mask]` | `numpy>=1.24`, `opencv-python-headless>=4.8`, `shapely>=2.0` | `yoao_plugin_sdk.inference.mask_utils`（掩码转多边形、COCO RLE、交互提示适配） |
| `[qualification]` | `PyJWT>=2.8,<3`, `uvicorn>=0.29` | `yoao_plugin_sdk.inference.runtime.qualification_http`（环回准入验证辅助） |
| `[format]` | 无额外运行时依赖 | 声明格式适配器扩展点依赖边界 |
| `[trainer]` | 无额外运行时依赖 | 声明训练器扩展点依赖边界 |

<!-- plugin-sdk-python:end -->

## 核心模块与导出符号

### 1. 清单与凭据辅助（基础包）

- `yoao_plugin_sdk.manifest`（顶层 `yoao_plugin_sdk` 同步重导出）：
  - `EXTENSION_MANIFEST_SCHEMA`（`"yoao-extension-manifest/v1"`）、`EXTENSION_POINTS`
  - `ExtensionManifestV1`、`ExtensionResourceV1`、`validate_manifest_dict`、`load_manifest_file`
- `yoao_plugin_sdk.auth`：
  - `verify_bearer_token`：基于 `hmac.compare_digest` 的恒定时间 Bearer 鉴权辅助
  - `read_secret`：支持直接环境变量与 `*_FILE` 只读文件的凭据读取，拒绝两者同时配置

### 2. 训练器运行时与契约（`yoao_plugin_sdk.trainer`）

全部组件零 ML 框架依赖，供训练器插件直接复用：

- `protocol`：`TrainerCapabilitiesV1`、`ValidateConfigResultV1`、`TrainSpecV1`、`TrainEventV1`、`TrainReceiptV1`、`PreviewSpecV1`、`PreviewReportV1`、`canonical_json_bytes`、`canonical_json_digest`
- `files`：`digest_file`、`atomic_write_bytes`、`atomic_write_json`、`immutable_copy`、`sync_directory`
- `errors`：`TrainerError`、`InputMismatchError`、`NativeConfigurationMismatch`、`NativeRuntimeMismatch`、`DatasetContractError`、`classify_failure`、`sanitize_failure_message`
- `runtime`：`EventEmitter`、`CheckpointSlotStore`、`SUPERVISOR_OWNED_ARTIFACTS`、`build_artifact_entry`、`load_dataset_identity`、`run_with_signal_receipt`
- `membership`：`InputMembership`、`POLICY_DIGEST`、`member_records`、`contract_for`、`observed_members`
- `dataset` & `validation` & `cli`：`validate_source_lineage`、`validate_frozen_manifest_core`、`validate_sample_files`、`validate_yolo_bbox_label`、`validate_value`、`normalized`、`metrics_of`、`TrainerPlugin`、`run_trainer_cli`

### 3. 格式适配器模型与运行时（`format_adapter`）

- `yoao_plugin_sdk.format_adapter`：`yoao-format-adapter/stdio-v1` 运行时与协议模型：
  - 运行时与安全辅助：`run_stdio_adapter(parse_import=..., render_export=...)`、`resolve_confined_path`、`StdioAdapterError`、`ImportContext`、`ExportContext`
  - 协议常量与限额：`FORMAT_ADAPTER_PROTOCOL`、`FORMAT_ADAPTER_PROTOCOL_STDIO_V1`、`SUPPORTED_FORMAT_ADAPTER_PROTOCOLS`、`MAX_STDIO_RECORD_BYTES`（`4 MiB`）、`DEFAULT_FILE_CHUNK_BYTES`（`256 KiB`）、`MAX_PARSED_ITEMS`、`MAX_EXPORT_FILES`、`MAX_EXPORT_MEDIA_LAYOUT`、`ENV_INPUT_DIR`、`ENV_OUTPUT_DIR`、`BUILTIN_FORMAT_IDS`、`BUILTIN_FORMAT_GROUPS`
  - 数据模型：`FormatAdapterImportSpec`、`FormatAdapterExportSpec`、`ParsedAnnotation`、`ParsedItem`、`ExportTaskRecord`、`ExportFile`（提供 `from_bytes` 与 `content_bytes`）、`ExportMediaRef`
  - 离线探针校验（`yoao_plugin_sdk.format_adapter.check`）：`check_format_adapter_package`、`FormatCheckReportV1`、`FormatCheckStepV1`（对应 CLI `yoao-plugin format check <dir>`）

### 4. 推理创作接口与共享运行时

- `yoao_plugin_sdk.ui_view` 与 `yoao_plugin_sdk.proposals`（基础包可用，无前端依赖）：分别提供 `yoao-ui-view/v1` 声明式只读视图构造与校验（`ui_view`、`section`、`kv_list`、`table`、`metric_row`、`form`、`action_bar`、`alert`、`markdown`、`focus_annotation`、`seek_frame`、`invoke_rpc`、`validate_ui_view`）以及独立的 `yoao-ui-proposal/v1` 提案构造辅助（`bbox_candidate`、`polygon_candidate`、`propose_candidates_bundle`、`patch_selected_attributes_bundle`，严格禁止在视图节点中混入提交指令）；在 `[inference-runtime]` 中通过 `plugin_service.register_plugin_rpc_handlers(app, handlers, proposal_handlers=...)` 将只读处理函数与提案处理函数分开注册到受实例 Bearer 与排空计数保护的 `POST /plugin-rpc/{method}` 路由（示例见 `YOAO-Plugins/examples/attribute-qc-inspector`）
- `yoao_plugin_sdk.inference.ui_modes`（基础包可用，无额外运行时依赖，顶层 `yoao_plugin_sdk.inference` 与 `yoao_plugin_sdk.inference.runtime` 同步导出）：`InferenceUiModeV1`、`HostToolIconV1`、`PluginSvgIconV1`、`validate_ui_modes_list`、`WORKBENCH_TOOL_ICON_IDS`、`MAX_INFERENCE_UI_MODES`，与平台共享契约保持 JSON Schema 一致
- `yoao_plugin_sdk.inference.authoring`（由 `[inference]` 提供，顶层 `yoao_plugin_sdk.inference` 延迟导出）：`Detection`、`DetectionConfig`、`DetectionModel`、`DetectionProvider`、`create_detection_app`、`load_manifest`（`0.2.1` 起示例脚手架自动填充 `plugin_identity`，受管模式自动填充 `runtime_info.device`）
- `yoao_plugin_sdk.inference.runtime`（由 `[inference-runtime]` 提供）：`ManagedLruPool`、`TrackerSessionManager`、`ManagedGpuLifecycle`、`ManagedModelStore`（支持 POSIX 与 Windows 原生文件锁及原子发布，不依赖 `fcntl`）、`perf_hud`（`NvmlPerfHudCollector` 实测 NVML 物理 GPU / MIG UUID 与进程所属 Linux cgroup CPU/内存采样；缺少 Python NVML 绑定时支持显式传入 `allow_nvidia_smi_fallback=True` 按绑定 UUID/索引回退至 `nvidia-smi` 采样）、`plugin_service`（`plugin_manifest_identity`、`direct_plugin_setup_fields`）与 `uv_qualification` / `uv_cuda`（`qualify_uv_gpu`、`verify_model`，按 `YOAO_PLUGIN_LOCKFILE` 实测受管 uv 进程的 CUDA 显存释放并与 `ManagedGpuLifecycle` 的 `boot_id` 绑定）
- `yoao_plugin_sdk.inference.mask_utils`（由 `[mask]` 提供）：`mask_to_polygon`、`mask_to_multi_polygon`、`mask_to_preview_polygon`、`normalize_coords`、`encode_coco_rle`、`decode_coco_rle`、`validate_coco_rle`

::: tip 与早期包的对应关系
早期独立发行的 `yoao-inference-plugin-sdk` 已合入统一包 `yoao-plugin-sdk[inference]`，共享运行时与掩码工具亦已并入 `[inference-runtime]` 与 `[mask]` extra。仅 `[inference-runtime]` 和 `[inference]` 需要平台 `yoao-sdk[protocol]` 便携契约包（版本范围见上方可选依赖表，同样已发布至 PyPI）。
:::

### 只读图片分析

受管推理插件需要配套支持 `yoao-image-analysis/v1` 的平台协议包和作者 SDK。先通过 `install_plugin_service` 或 `install_plugin_boundary` 安装生命周期边界，再从 `yoao_plugin_sdk.inference.runtime.plugin_service` 导入 `register_plugin_rpc_handlers`，调用 `register_plugin_rpc_handlers(app, {}, analysis_handlers={"analyze": analyze})`。不要把 `analyze` 放进普通视图方法表。`POST /plugin-image-analysis/analyze` 走预测工作负载准入，支持同步和异步处理函数。

处理函数从请求的 `image` 读取临时 `url`、原图 `width`、`height` 和 `version`。只在本次分析中使用这个地址，不写入日志或返回给面板。用 `yoao_plugin_sdk.image_analysis` 的 `heatmap_transform` 描述预处理，`heatmap_2d_result` 返回与本次 `task_id`、`image.version`、`model_id`、`target` 一致的网格。大网格优先选 `encoding="float32_le_b64"`；尺寸合规但序列化后超限的结果同样会被拒绝。

## 安装命令示例

在线环境可直接从 PyPI 安装；离线或受控环境请按[发布清单](../../dev/release#distribution)核验 `yoao-plugin-sdk` 及配套依赖（开发推理插件时包含 `yoao-sdk[protocol]`）并放入本地 wheelhouse。

```sh
# 在线直接从 PyPI 安装基础包或推理开发 extra
python -m pip install yoao-plugin-sdk
python -m pip install "yoao-plugin-sdk[inference]"

# 离线/受控环境从已核验 wheelhouse 安装
# python -m pip install --no-index --find-links /path/to/verified-wheelhouse yoao-plugin-sdk
# python -m pip install --no-index --find-links /path/to/verified-wheelhouse "yoao-plugin-sdk[inference]"

# 初始化并校验一个 stdio-v1 格式适配器示例包
yoao-plugin init --type format_adapter --example ./my-format-plugin
yoao-plugin validate ./my-format-plugin/manifest.json
yoao-plugin format check ./my-format-plugin

# 运行核心、格式适配器与训练器测试（在 YOAO/packages/plugin-sdk-python 目录）
python -m pytest tests/test_sdk.py tests/test_format_adapter_sdk.py tests/trainer
```

## 相关页面

- [快速开发推理插件](./inference-quickstart)
- [开发自定义训练器插件](./trainer-quickstart)
- [CLI 检查与镜像打包](./cli-and-packaging)
