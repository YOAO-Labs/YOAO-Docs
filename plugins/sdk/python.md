---
title: Python SDK 参考（yoao-plugin-sdk）
description: yoao-plugin-sdk 的模块架构、6 个可选 extra、安装方式与五类扩展点协议模型参考
audience: [dev]
type: reference
status: stable
last_reviewed: 2027-01-01
---

# Python SDK 参考（`yoao-plugin-sdk`）

`yoao-plugin-sdk`（源码位于 [YOAO/packages/plugin-sdk-python](https://github.com/YOAO-Labs/YOAO/tree/dev/packages/plugin-sdk-python)，要求 Python `>=3.10`）为五类扩展点（`inference`、`trainer`、`format_adapter`、`theme`、`workbench`）提供统一清单模型、脚手架、鉴权辅助、协议校验与共享运行时组件。下方的包版本、依赖列表与 CLI 子命令由脚本从 `YOAO` 主仓源码提取生成。

<!-- plugin-sdk-python:start -->

## 包信息与可选依赖（extras）

- **包名**：`yoao-plugin-sdk`（当前版本 `0.5.0`，Python `>=3.10`，License：MIT）
- **基础依赖**：仅 `pydantic>=2.5`，不锁定 PyTorch、TorchVision 或 OpenCV 版本
- **CLI 入口**：`yoao-plugin = "yoao_plugin_sdk.cli:main"`（基础命令：`version`、`validate`、`init`、`format check`、`trainer check`；推理 extra 增加 `dev`、`check`、`build`）

| Extra | 运行时依赖 | 适用场景与主要命名空间 |
| --- | --- | --- |
| 基础包（无 extra） | `pydantic>=2.5` | `yoao_plugin_sdk.{manifest,auth,cli,inference,trainer,format_adapter,ui_view,proposals,image_analysis}` |
| `[inference-runtime]` | `yoao-sdk[protocol]>=0.22.0,<0.25`, `httpx>=0.27`, `fastapi>=0.110`, `cryptography>=43.0.0`, `pillow>=10.0` | `yoao_plugin_sdk.inference.runtime`（LRU 池、追踪会话、受管 GPU 生命周期、`plugin_service`） |
| `[inference]` | `yoao-sdk[protocol]>=0.22.0,<0.25`, `build>=1.2,<2`, `httpx>=0.27`, `fastapi>=0.115`, `cryptography>=43.0.0`, `pillow>=10.0`, `uvicorn>=0.30` | `DetectionProvider` / `create_detection_app` 作者接口与 `dev` / `check` / `build` 命令 |
| `[mask]` | `numpy>=1.24`, `opencv-python-headless>=4.8`, `shapely>=2.0` | `yoao_plugin_sdk.inference.mask_utils`（掩码转多边形、COCO RLE、交互提示适配） |
| `[qualification]` | `PyJWT>=2.8,<3`, `uvicorn>=0.29` | `yoao_plugin_sdk.inference.runtime.qualification_http`（环回准入验证辅助） |
| `[format]` | 无额外运行时依赖 | 声明格式适配器扩展点依赖边界 |
| `[trainer]` | 无额外运行时依赖 | 声明训练器扩展点依赖边界 |

<!-- plugin-sdk-python:end -->

## 核心模块与导出符号

### 1. 清单与凭据辅助（基础包）

- `yoao_plugin_sdk.manifest`（顶层 `yoao_plugin_sdk` 同步重导出）：
  - `EXTENSION_MANIFEST_SCHEMA`（`"yoao-extension-manifest/v1"`）、`EXTENSION_POINTS`（`inference`、`format_adapter`、`trainer`、`theme`、`workbench`）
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
- `dataset`、`validation` 与 `cli`：`validate_source_lineage`、`validate_frozen_manifest_core`、`validate_sample_files`、`validate_yolo_bbox_label`、`validate_value`、`normalized`、`metrics_of`、`TrainerPlugin`、`run_trainer_cli`

### 3. 格式适配器模型与运行时（`yoao_plugin_sdk.format_adapter`）

- 运行时与安全辅助：`run_stdio_adapter(parse_import=..., render_export=...)`、`resolve_confined_path`、`StdioAdapterError`、`ImportContext`、`ExportContext`
- 协议常量与限额：`FORMAT_ADAPTER_PROTOCOL`、`FORMAT_ADAPTER_PROTOCOL_STDIO_V1`、`SUPPORTED_FORMAT_ADAPTER_PROTOCOLS`、`MAX_STDIO_RECORD_BYTES`（`4 MiB`）、`DEFAULT_FILE_CHUNK_BYTES`（`256 KiB`）、`MAX_PARSED_ITEMS`、`MAX_EXPORT_FILES`、`MAX_EXPORT_MEDIA_LAYOUT`、`ENV_INPUT_DIR`、`ENV_OUTPUT_DIR`、`BUILTIN_FORMAT_IDS`、`BUILTIN_FORMAT_GROUPS`
- 数据模型：`FormatAdapterImportSpec`、`FormatAdapterExportSpec`、`ParsedAnnotation`、`ParsedItem`、`ExportTaskRecord`、`ExportFile`（提供 `from_bytes` 与 `content_bytes`）、`ExportMediaRef`
- 离线探针校验（`yoao_plugin_sdk.format_adapter.check`）：`check_format_adapter_package`、`FormatCheckReportV1`、`FormatCheckStepV1`（对应 CLI `yoao-plugin format check <dir>`）

### 4. 推理作者接口、UI 视图与掩码工具

- `yoao_plugin_sdk.ui_view`、`yoao_plugin_sdk.proposals` 与 `yoao_plugin_sdk.image_analysis`（基础包可用，无前端依赖）：分别提供 `yoao-ui-view/v1` 声明式只读视图构造与校验、`yoao-ui-proposal/v1` 提案构造辅助（严禁在视图节点中混入提交指令）以及 `yoao-image-analysis/v1` 热图预处理与结果构造（`heatmap_transform`、`heatmap_2d_result`）。
- `yoao_plugin_sdk.inference.ui_modes`（基础包可用，顶层 `yoao_plugin_sdk.inference` 与 `yoao_plugin_sdk.inference.runtime` 同步导出）：`InferenceUiModeV1`、`HostToolIconV1`、`PluginSvgIconV1`、`validate_ui_modes_list`、`WORKBENCH_TOOL_ICON_IDS`、`MAX_INFERENCE_UI_MODES`，与平台共享契约保持 JSON Schema 一致。
- `yoao_plugin_sdk.inference.authoring`（由 `[inference]` 提供，顶层 `yoao_plugin_sdk.inference` 延迟导出）：`Detection`、`DetectionConfig`、`DetectionModel`、`DetectionProvider`、`create_detection_app`、`load_manifest`。示例脚手架自动填充 `plugin_identity`，受管模式自动填充 `runtime_info.device`；`[inference]` 内置 `build>=1.2,<2`，可直接执行隔离 wheel 构建。
- `yoao_plugin_sdk.inference.mask_utils`（由 `[mask]` 提供）：`mask_to_polygon`、`mask_to_multi_polygon`、`mask_to_preview_polygon`、`normalize_coords`、`encode_coco_rle`、`decode_coco_rle`、`validate_coco_rle`。

::: tip 与早期包的对应关系
早期独立发行的 `yoao-inference-plugin-sdk` 已合入统一包 `yoao-plugin-sdk[inference]`，共享运行时与掩码工具亦已并入 `[inference-runtime]` 与 `[mask]` extra。仅 `[inference-runtime]` 和 `[inference]` 依赖平台 `yoao-sdk[protocol]` 便携契约包。
:::

## 安装与测试命令

在线环境可直接从 PyPI 安装；离线或受控环境请按[发布清单](/dev/release#distribution)核验 `yoao-plugin-sdk` 及配套依赖（开发推理插件时包含 `yoao-sdk[protocol]`）后放入本地 wheelhouse。

```sh
# 在线直接从 PyPI 安装基础包或推理开发 extra
python -m pip install yoao-plugin-sdk
python -m pip install "yoao-plugin-sdk[inference]"

# 离线或受控环境从已核验 wheelhouse 安装
# python -m pip install --no-index --find-links /path/to/verified-wheelhouse yoao-plugin-sdk
# python -m pip install --no-index --find-links /path/to/verified-wheelhouse "yoao-plugin-sdk[inference]"

# 初始化并校验一个 stdio-v1 格式适配器工程
yoao-plugin init --type format_adapter ./my-format-plugin
yoao-plugin validate ./my-format-plugin/manifest.json
yoao-plugin format check ./my-format-plugin

# 运行核心、格式适配器与训练器测试（在 YOAO/packages/plugin-sdk-python 目录）
python -m pytest tests/test_sdk.py tests/test_format_adapter_sdk.py tests/trainer
```

## 进阶：共享运行时、GPU 准入与性能采样

以下模块面向编写完整受管推理后端或接入 GPU 仲裁的高级作者，常规检测插件只需先完成[快速开发推理插件](./inference-quickstart)。平台侧 GPU 生命周期与仲裁协议规范见[Inference Protocol v2](../protocols/inference-v2)。

- **受管运行时（`yoao_plugin_sdk.inference.runtime`，由 `[inference-runtime]` 提供）**：
  - `ManagedLruPool`、`TrackerSessionManager`、`ManagedGpuLifecycle`、`ManagedModelStore`（支持 POSIX 与 Windows 原生文件锁及原子发布，不依赖 `fcntl`）。
  - `plugin_service`：提供受管与直连服务边界封装（`install_plugin_service`、`install_plugin_boundary`、`plugin_manifest_identity`、`direct_plugin_setup_fields`、`plugin_setup_fields`、`register_plugin_rpc_handlers`）。
  - `uv_qualification` / `uv_cuda`：`qualify_uv_gpu` 与 `verify_model` 按 `YOAO_PLUGIN_LOCKFILE` 实测受管 `uv_venv` 进程的 CUDA 显存分配与释放，并与 `ManagedGpuLifecycle` 的 `boot_id` 绑定；不替代 OCI 镜像资格验证或平台签名 GPU 准入。
  - `perf_hud`：`NvmlPerfHudCollector` 实测 NVML 物理 GPU / MIG UUID 与进程所属 Linux cgroup CPU/内存采样；缺少 Python NVML 绑定时支持显式传入 `allow_nvidia_smi_fallback=True` 按绑定 UUID 或索引回退至 `nvidia-smi`。
- **只读图片分析与插件 RPC（`register_plugin_rpc_handlers`）**：
  - 先通过 `install_plugin_service` 或 `install_plugin_boundary` 安装生命周期边界，再从 `yoao_plugin_sdk.inference.runtime.plugin_service` 调用 `register_plugin_rpc_handlers(app, handlers, proposal_handlers=..., analysis_handlers={"analyze": analyze})` 将只读视图、提案与图片分析路由分开注册。
  - 不要把 `analyze` 放进普通视图方法表。`POST /plugin-image-analysis/analyze` 走预测工作负载准入，支持同步与异步处理函数。处理函数从请求的 `image` 读取临时 `url`、原图 `width`、`height` 和 `version`，只在本次分析中使用该地址且不写入日志或返回给面板；用 `yoao_plugin_sdk.image_analysis` 的 `heatmap_transform` 与 `heatmap_2d_result` 返回与 `task_id`、`image.version`、`model_id`、`target` 一致的网格（大网格优先使用 `encoding="float32_le_b64"`）。
- **环回准入验证（`[qualification]`）**：`yoao_plugin_sdk.inference.runtime.qualification_http` 提供本地准入验收使用的环回 HTTP 客户端与路由准入辅助。
- **跨仓发布与发包流程**：请转至[发布流程（SDK 发布与下游更新）](/dev/release#sdk-rollout)。

## 相关页面

- [Plugin-SDK 概览](./)
- [快速开发推理插件](./inference-quickstart)
- [开发自定义训练器插件](./trainer-quickstart)
- [CLI 检查与镜像打包](./cli-and-packaging)
