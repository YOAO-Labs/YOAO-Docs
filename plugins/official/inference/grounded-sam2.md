---
title: Grounded-SAM2 推理插件
description: yoao-grounded-sam2-plugin 的开放词汇检测、交互分割、视频跟踪能力与权重/环境配置
audience: [super_admin, project_admin, dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# Grounded-SAM2 推理插件

`yoao-grounded-sam2-plugin`（源码位于 `YOAO-Plugins/plugins/inference/grounded-sam2/`，当前版本 `1.1.0`）基于 GroundingDINO 与 SAM 2.1（`IDEA-Research/Grounded-SAM-2`）实现开放词汇检测、交互式图像分割与有状态视频跟踪。插件遵循 [Inference Protocol v2](../../protocols/inference-v2)（v2.2），分别维护图像模型池与视频模型池，支持容器与 `uv_venv` 源码快照两种交付方式。

## 能力与模型目录

| `/setup` 模型 ID | 任务 | 组合形态 | 提示类型 | 输入 | 输出 |
| --- | --- | --- | --- | --- | --- |
| `grounded-sam2-detection` | `detect` | `atom`（DINO） | `text` | `full_image`、`crop` | `bbox` |
| `grounded-sam2-segmentation` | `segment` | `composite`（DINO + SAM 2.1） | `text` | `full_image`、`crop` | `polygon`（`mask` / `both`） |
| `grounded-sam2-interactive-seg` | `interactive_seg` | `atom`（SAM 2.1，交互式） | `point`、`interactive_box`、`mask`、`scribble` | `full_image` + 提示 | `polygon`、`mask`（支持多候选与低分辨率 logits） |
| `grounded-sam2-box-seg` | `segment` | `atom`（SAM 2.1，可批处理） | `bbox` | `bbox_prompt`、`full_image` | `polygon` |
| `grounded-sam2-tracker` | `tracker` | `composite`（SAM 2.1 Video，交互式） | `point`、`bbox`、`correction_frame` | `video` + 提示 | `bbox`、`polygon`、`mask`（支持正反向窗口跟踪） |

- **SAM 2.1 规格**（`sam_variant`）：`tiny`（默认）、`small`、`base_plus`、`large`（对应 `sam2.1_hiera_{tiny,small,base_plus,large}.pt`）。
- **GroundingDINO 规格**（`dino_variant`）：`T`（默认，`groundingdino_swint_ogc.pth`）与 `B`（`groundingdino_swinb_cogcoor.pth`）。
- 图像模型池同时构造 SAM 2.1 与 GroundingDINO；视频跟踪使用独立 `VideoPool` 并支持跨窗口有状态上下文会话。

## 模型权重与资产

仓库与构建镜像均不包含模型权重或分词器文件。服务强制开启 Hugging Face 离线模式（`HF_HUB_OFFLINE=1`、`TRANSFORMERS_OFFLINE=1`），缺失权重时直接报错。`grounded_sam2_plugin/pretrained-assets.json` 记录了 SAM 2.1、GroundingDINO 与 `bert-base-uncased` 的 SHA-256 摘要。

- 受管容器模式从 `YOAO_PLUGIN_DATA_DIR/checkpoints` 读取权重；受管 `uv_venv` 进程按 `manifest.json` 权重计划（`weight_plan`，36 组规格 / 11 个文件）从 `YOAO_PLUGIN_DATA_DIR/models` 读取权重；独立模式下默认读取 `CHECKPOINT_DIR`（`/app/checkpoints`）。
- 所有图像变体均须在权重目录下的 `bert-base-uncased/` 子目录准备完整的本地 BERT 文件（`config.json`、`tokenizer.json`、`tokenizer_config.json`、`vocab.txt`、`model.safetensors`）；视频跟踪仅需 SAM 2.1 权重。
- 管理员可在获准环境中运行 `scripts/download_checkpoints.py` 下载 SAM 2.1 与 GroundingDINO 权重，BERT 文件须另行准备。

## 关键配置

容器默认入口为 `uvicorn main:app --host 0.0.0.0 --port 8001 --workers 1`。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CHECKPOINT_DIR` | `/app/checkpoints` | 独立模式权重目录（插件模式使用 `YOAO_PLUGIN_DATA_DIR/checkpoints`） |
| `SAM_VARIANT` | `tiny` | 默认 SAM 2.1 规格（`tiny`、`small`、`base_plus`、`large`） |
| `DINO_VARIANT` | `T` | 默认 GroundingDINO 规格（`T`、`B`） |
| `BOX_THRESHOLD` | `0.35` | 默认 GroundingDINO 检测框阈值 |
| `TEXT_THRESHOLD` | `0.25` | 默认 GroundingDINO 文本阈值 |
| `EMBEDDING_CACHE_SIZE` | `16` | 交互式分割图像特征缓存容量 |
| `MODEL_POOL_CAP` | `1` | 图像模型池常驻上限 |
| `VIDEO_MODEL_POOL_CAP` | `1` | 视频跟踪模型池常驻上限 |
| `MODEL_POOL_BUILD_TIMEOUT` | `30` | 图像模型冷启动等待超时（秒） |
| `VIDEO_MODEL_POOL_BUILD_TIMEOUT` | `60` | 视频模型冷启动等待超时（秒） |
| `IDLE_UNLOAD_SECONDS` | `600` | 图像模型池空闲卸载阈值（秒） |
| `VIDEO_IDLE_UNLOAD_SECONDS` | `600` | 视频模型池空闲卸载阈值（秒） |
| `VIDEO_TRACKER_MAX_WINDOW_FRAMES` | `300` | 单次视频跟踪窗口最大帧数 |
| `VIDEO_TRACKER_MAX_CONTEXT_FRAMES` | `300` | 有状态视频上下文最大帧数（大于窗口帧数时启用会话模式） |
| `LOG_LEVEL` | `INFO` | Python 日志级别 |

受管插件模式同时读取 `YOAO_PLUGIN_TOKEN_FILE`、`YOAO_PLUGIN_DATA_DIR`、`YOAO_PLUGIN_DEVICE`、`YOAO_PLUGIN_ASSET_MANIFEST_SHA256`、`YOAO_PLUGIN_REGISTRY_ID`、`ROUTE_REGISTRY_ID`、`YOAO_PLUGIN_GPU_RESOURCE_ID`、`YOAO_PLUGIN_GPU_UUID` 与 `YOAO_PLUGIN_GPU_KEYRING_FILE`。容器模式另需 `CUDA_VERSION` 以及经审批的验收报告（`YOAO_PLUGIN_QUALIFICATION_FILE` / `YOAO_PLUGIN_QUALIFICATION_SHA256`）；`uv_venv` 进程校验权重计划摘要，并在每次启动时结合 `YOAO_PLUGIN_LOCKFILE` 实测 GPU 显存释放情况，在 `/setup.uv_gpu_qualification` 返回结果。

## 运行环境与依赖

- **Python**：`>=3.10,<3.11`
- **运行目标（`runtime_targets`）**：支持 `container`（`linux/amd64/cuda`，显存预算 `4096 MiB`）与 `uv_venv` 源码快照（`linux/amd64/cuda`，系统依赖 `cuda-toolkit>=12.1`、`ninja-build`、`patch`、`gcc`、`g++`、`libgl1`、`libglib2.0-0`）
- **推理栈**：`torch==2.3.1`、`torchvision==0.18.1`、CUDA `12.1`、`yoao-plugin-sdk[inference-runtime]==0.2.0`、`yoao-sdk[protocol]==0.21.0`
- **子模块**：构建镜像或执行 `uv sync --locked` 前需递归初始化 Git 子模块 `vendor/grounded-sam-2`；源码构建通过 `patch` 在私有目录为 GroundingDINO 应用补丁，不改动检出源码。
- **设备策略**：受管 CUDA 插件模式拒绝回退 CPU。

## 许可证与合规

第一方插件源码采用 MIT 许可证。`vendor/grounded-sam-2` 上游源码及模型权重（SAM 2.1、GroundingDINO、`google-bert/bert-base-uncased`）适用 Apache-2.0（镜像在 `/usr/share/licenses/grounded-sam2-vendor` 保留上游声明，含 BSD-3-Clause `cctorch` 声明）；分发与部署前须独立核验第三方条款。

## 相关页面

- [安装官方与自定义推理插件](../../manage/inference-install)
- [交互式智能工具 (SAM)](/user-guide/workbench/sam-tool)
- [视频 AI 追踪](/user-guide/workbench/video-propagate)
