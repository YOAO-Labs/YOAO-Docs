---
title: Ultralytics YOLO 推理插件
description: yoao-ultralytics-yolo-plugin 的多任务能力目录、预训练与受控训练权重、配置参数及 AGPL-3.0 合规说明
audience: [super_admin, project_admin, dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# Ultralytics YOLO 推理插件

`yoao-ultralytics-yolo-plugin`（源码位于 `YOAO-Plugins/plugins/inference/ultralytics-yolo/`，插件 ID `ultralytics-yolo`，当前版本 `1.1.0`）是基于 Ultralytics YOLO `8.4.183` 与固定提交的 Ultralytics CLIP 分支实现的官方多任务推理插件。插件遵循 [Inference Protocol v2](../../protocols/inference-v2)（v2.2），提供模型池化的 PyTorch 推理运行时，支持容器与 `uv_venv` 源码快照两种交付方式，并同时支持官方预训练模型与平台受控自训权重回流。

## 能力与模型目录

| `/setup` 模型 ID | 任务 | 提示类型 | 输入 | 输出 | 支持的系列与规格 |
| --- | --- | --- | --- | --- | --- |
| `detect` | `detect` | `none` | `full_image`、`crop` | `bbox` | `yolov8`（`n/s/m/l/x`）、`yolov9`（`t/s/m/c/e`）、`yolov10`（`n/s/m/b/l/x`）、`yolo11`（默认 `yolo11`/`s`）、`yolo12`、`yolo26`、`rtdetr`（`l/x`） |
| `segment` | `segment` | `none` | `full_image`、`crop` | `polygon`（受控分割模型输出原生 RLE） | `yolov8`、`yolov9`（`c/e`）、`yolo11`（默认 `yolo11`/`s`）、`yolo26` |
| `pose` | `pose` | `none` | `full_image`、`crop` | `keypoint` | `yolov8`、`yolo11`（默认 `yolo11`/`s`）、`yolo26` |
| `obb` | `obb` | `none` | `full_image`、`crop` | `rotated_bbox` | `yolov8`、`yolo11`（默认 `yolo11`/`s`）、`yolo26` |
| `detect-world` | `detect` | `text` | `full_image`、`crop` | `bbox` | `yolo-worldv2`（默认 `s`）、`yolo-world`（`s/m/l/x`） |
| `detect-yoloe` | `detect` | `text` | `full_image`、`crop` | `bbox` | `yoloe-v8`（`s/m/l`）、`yoloe-11`（默认 `s`，`s/m/l`）、`yoloe-26` |
| `segment-yoloe` | `segment` | `text` | `full_image`、`crop` | `polygon`（`mask` / `both`） | `yoloe-v8`、`yoloe-11`（默认 `s`）、`yoloe-26` |
| `exemplar-yoloe` | `interactive_seg` | `exemplar` | `full_image` | `bbox`、`polygon` | `yoloe-v8`、`yoloe-11`（默认 `s`）、`yoloe-26`；支持多正框提示，不支持负框 |
| `track` | `tracker` | `none` | `video` | 带 `track_id` 的 `bbox` | 复用 `detect` 系列与规格，支持 `bytetrack` 与 `botsort`（默认 BoT-SORT 关闭 ReID） |

- 合法的系列与规格组合在 `model_registry.py` 声明，非法组合直接报错拒绝。
- 受控 Ultralytics 检测与实例分割训练模型依据不可变训练回执校验，并支持平台逐样本评估请求。

## 模型权重与资产

使用 `uv_venv` 源码快照部署时，先安装服务与锁定依赖，再在实例详情中从按需权重计划（`weight_plan`，4 组规格 / 4 个文件：YOLOv8n 与 YOLO11n 检测/分割）选择模型并核实 AGPL-3.0 或适用商业授权后下载；目标机从 Ultralytics 发布页拉取所选文件并校验 SHA-256，不会在推理时自动下载，读取授权不等于离线再分发许可。以下 `model-assets` 流程适用于容器模式。

仓库与构建镜像均不包含模型权重。`yolo_plugin/pretrained-assets.json` 描述了 30 个受控检测与分割基础模型（`yolov8`、`yolo11`、`yolo26` 各 `n/s/m/l/x`）以及 6 个推理与文本编码器资产（`yolo11s-pose.pt`、`yolo11s-obb.pt`、`yolov8s-worldv2.pt`、`yoloe-11s-seg.pt`、`ViT-B-32.pt`、`mobileclip_blt.ts`）。

- 插件模式（设置 `YOAO_PLUGIN_TOKEN_FILE`）下，可变权重与回执位于 `YOAO_PLUGIN_DATA_DIR/checkpoints`，已校验受控资产位于 `YOAO_PLUGIN_DATA_DIR/model-assets`。
- 独立模式下默认从 `YOLO_CHECKPOINTS_DIR`（`/app/checkpoints`）读取权重。
- 管理员可运行 `python -m scripts.prepare_assets`（从已审批本地文件准备受控资产）或 `python -m scripts.download_weights`（按需下载闭集官方权重）。
- 设置 `YOLO_STRICT_OFFLINE=1` 可禁止 Ultralytics 联网下载权重；离线运行开放词汇模型前须提前准备好文本编码器。

## 关键配置

容器默认入口为 `uvicorn main:app --host 0.0.0.0 --port 8003 --workers 1`。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `YOAO_PLUGIN_TOKEN_FILE` | 平台注入 | 只有受平台监督、仅监听回环地址的本机插件可省略令牌。容器和远端实例由平台单独注入 `YOAO_PLUGIN_TOKEN_FILE`，显式指定的文件无效时拒绝启动。 |
| `YOAO_PLUGIN_DEVICE` / `YOLO_DEVICE` | `cuda:0` | 运行设备（`cpu` 或 `cuda:0`）；插件模式读取 `YOAO_PLUGIN_DEVICE` |
| `YOAO_PLUGIN_DATA_DIR` / `YOLO_CHECKPOINTS_DIR` | `/app/checkpoints` | 资产根目录；插件模式使用 `YOAO_PLUGIN_DATA_DIR` |
| `YOLO_MODEL_POOL_CAP` | `2` | 模型池最大常驻模型数 |
| `YOLO_BUILD_TIMEOUT` | `30` | 冷启动构建等待超时（秒） |
| `YOLO_IDLE_UNLOAD_SECONDS` | `600` | 空闲自动卸载阈值（秒，`<=0` 关闭） |
| `YOLO_IDLE_CHECK_INTERVAL` | `60` | 空闲检查周期（秒） |
| `YOLO_STRICT_OFFLINE` | `0` | 设为 `1` 时禁止联网下载权重 |
| `YOLO_TRACKER_MAX_FRAMES` | `900` | 单次视频跟踪请求最大帧数 |
| `LOG_LEVEL` | `INFO` | Python 日志级别 |

插件模式同时读取 `YOAO_PLUGIN_ID`、`YOAO_PLUGIN_VERSION`、`YOAO_PLUGIN_REGISTRY_ID` 与 `ROUTE_REGISTRY_ID`。受管 CUDA 部署另需 `YOAO_PLUGIN_GPU_RESOURCE_ID`、`YOAO_PLUGIN_GPU_UUID`、`YOAO_PLUGIN_GPU_KEYRING_FILE`、`CUDA_VERSION=13.2`，以及经审批的验收报告与摘要（`YOAO_PLUGIN_QUALIFICATION_FILE` / `YOAO_PLUGIN_QUALIFICATION_SHA256`）。

## 运行环境与依赖

- **Python**：`>=3.11,<3.14`
- **运行目标（`runtime_targets`）**：支持 `container`（`linux/amd64/cuda`，显存预算 `2048 MiB`）与 `uv_venv` 源码快照（`linux/amd64/cuda` 需 `cuda-driver>=12.8`、`libgl1`、`libglib2.0-0`；`linux/amd64/cpu` 需 `libgl1`、`libglib2.0-0`）
- **核心依赖**：`ultralytics==8.4.183`、固定提交 Ultralytics CLIP、`torch==2.14.1+cu132`、`torchvision==0.29.1+cu132`、CUDA `13.2`、`yoao-plugin-sdk[inference-runtime]==0.2.0`、`yoao-sdk[protocol]==0.21.0`
- **设备策略**：支持 CPU 与 CUDA；受管 CUDA 插件模式拒绝回退 CPU。
- **环境隔离**：顶层平铺模块（`main`、`schemas`、`predictor` 等）须安装在独立 Python 环境中，避免与其他平铺后端冲突。

## 许可证与合规

第一方 YOAO 源码采用 MIT 许可证。运行时依赖 `ultralytics==8.4.183` 与固定提交 CLIP 均采用 AGPL-3.0 许可证，因此组合运行时整体不视为 MIT，使用与分发前须独立评估 AGPL-3.0 及模型权重条款。

## 相关页面

- [安装官方与自定义推理插件](../../manage/inference-install)
- [Ultralytics YOLO 训练器插件](../trainer/ultralytics-yolo)
- [模型回流与默认预标](/user-guide/online-learning/models)
