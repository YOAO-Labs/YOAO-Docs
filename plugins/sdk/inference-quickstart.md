---
title: 快速开发推理插件
description: 使用 yoao-plugin-sdk[inference] 创建目标检测插件，运行本地开发服务、自动生成的 fixtures 契约检查与隔离 wheel 构建
audience: [dev]
type: tutorial
status: stable
last_reviewed: 2027-01-01
---

# 快速开发推理插件

本教程演示如何使用 `yoao-plugin-sdk[inference]` 在本机初始化一个可运行的 CPU 目标检测示例插件，用临时令牌文件跑通 `yoao-plugin dev` 与 `yoao-plugin check` 契约验收，并构建可分发的 wheel。

如果你已有任意语言的 HTTP 模型服务，仅需按协议接入平台，请直接查看[从零编写兼容 HTTP 后端](../protocols/http-from-scratch#direct-registration)。

## 1. 安装推理开发依赖

`yoao-plugin-sdk[inference]` 提供 `Detection`、`DetectionModel`、`DetectionProvider`、`create_detection_app`、`yoao-plugin` 开发命令以及 `build>=1.2,<2`，不绑定 PyTorch 或任何模型权重。在线环境无需额外安装 `[dev]`、`setuptools` 或 `wheel`。

```sh
python3.11 -m venv .venv
source .venv/bin/activate

# 在线环境直接从 PyPI 安装
python -m pip install "yoao-plugin-sdk[inference]"

# 离线或受控环境从已核验 wheelhouse 安装（含 yoao-sdk[protocol]）
# PIP_NO_INDEX=1 PIP_FIND_LINKS=/path/to/wheelhouse \
#   python -m pip install "yoao-plugin-sdk[inference]"
```

## 2. 初始化、校验并安装示例插件

```sh
yoao-plugin init --type inference --example ./my-detector-plugin
yoao-plugin validate ./my-detector-plugin/manifest.json
python -m pip install --no-deps ./my-detector-plugin
```

- **预期结果**：`init --example` 生成 `manifest.json`、`pyproject.toml`、`my_color_region_plugin.py` 以及配套测试样例 `fixtures/fixtures.json`、`fixtures/multi.png`、`fixtures/empty.png`。`validate` 输出 `{"valid": true, "extension_point": "inference", ...}`。
- 示例中的 `my_color_region_plugin.py` 是纯 CPU 颜色区域算法（按 RGB 阈值输出 `red-region`、`green-region`、`blue-region` 边界框，不是预训练模型），并自动在 `/setup` 中填充 `plugin_identity`。接入真实模型时，替换 `Provider.load`、`Model.predict` 与 `close`，并在交付前更新包名与 `manifest.json` 中的 `plugin_id`。

## 3. 启动本地开发服务（`yoao-plugin dev`）

在终端 1 进入插件目录并启动开发服务：

```sh
cd ./my-detector-plugin
yoao-plugin dev --entrypoint my-color-region-plugin --device cpu --port 8000
```

- **预期结果**：`yoao-plugin dev` 会隔离宿主环境变量、在权限 `0700` 的临时目录中创建权限 `0600` 的随机 Bearer 令牌文件、仅监听 `127.0.0.1` 并自动调用 `/warmup` 预热默认模型。就绪后终端打印如下三行（不打印令牌原文）：
  ```text
  Developer provider ready; this is not platform-managed qualification
  Token file: /tmp/yoao-inference-dev-.../token
  Verify with: YOAO_PLUGIN_TOKEN_FILE=/tmp/yoao-inference-dev-.../token yoao-plugin check --url http://127.0.0.1:8000 --fixtures .../fixtures/fixtures.json
  ```
- 按 `Ctrl+C` 或发送 `SIGTERM` 停止服务时，`yoao-plugin dev` 会自动终止子进程组并清理临时目录与令牌文件。若模型服务接受自定义 `serve` 参数，可放在 `--` 之后（不能覆盖 `--host`、`--port`、`--token-file` 或 `--device`），也可通过 `--fixtures <path>` 指定就绪提示里打印的样例路径。

::: warning 仅限本机开发
`yoao-plugin dev` 只监听环回地址，且不构成平台托管资格证明。跨主机或正式直连请改用插件自身的 `serve` 子命令绑定可达接口，传入独立的 `YOAO_PLUGIN_TOKEN_FILE`，且不要填写平台注册 ID。
:::

## 4. 运行契约与准确率验收（`yoao-plugin check`）

另开终端 2（保持同一虚拟环境），直接复制执行终端 1 打印的 `Verify with:` 命令：

```sh
YOAO_PLUGIN_TOKEN_FILE=/tmp/yoao-inference-dev-.../token \
  yoao-plugin check --url http://127.0.0.1:8000 --fixtures ./fixtures/fixtures.json
```

- **预期结果**：命令退出码为 `0`，stdout 输出 JSON 报告，确认 `/health`、未携带令牌请求拒止、`/setup` 模型声明、多目标与空图检测、类别/坐标/分数容差、越界参数 `422` 拒止与本地路径拒止全部通过：
  ```json
  {
    "scope": "http-endpoint",
    "checks": {
      "health": true,
      "authentication": true,
      "setup": true,
      "multi_detection": true,
      "empty_detection": true,
      "class_coordinates_score": true,
      "invalid_parameters": true,
      "local_path_rejected": true
    },
    "managed_gpu_qualified": false
  }
  ```
- 替换为真实模型后，更新 `fixtures/multi.png`、`fixtures/empty.png` 与 `fixtures/fixtures.json` 中的期望框（`box` 为 `[x, y, width, height]` 百分比坐标，`multi` 至少包含 2 个预期目标，`empty` 的 `detections` 为空数组），再重新运行 `yoao-plugin check`。

## 5. 构建可分发 wheel（`yoao-plugin build`）

验收通过后在插件目录构建 wheel：

```sh
yoao-plugin build .
```

- **预期结果**：默认调用 PEP 517 隔离构建（`python -m build --wheel`），在 `dist/` 下产出 `.whl` 并打印其 SHA-256 摘要。
- 在断网环境中，提前安装 `setuptools>=68` 与 `wheel`，再执行 `yoao-plugin build --no-isolation .`。

## 常见失败与修复

| 失败现象 | 原因与修复方法 |
| --- | --- |
| `'dev' requires optional inference dependencies` | 当前环境仅安装了基础包；改用 `python -m pip install "yoao-plugin-sdk[inference]"`。 |
| `installed console script 'my-color-region-plugin' was not found` | 尚未把插件包安装进当前虚拟环境；先执行 `python -m pip install --no-deps ./my-detector-plugin`。 |
| `YOAO_PLUGIN_TOKEN_FILE does not exist` 或 `403` | 旧的 `yoao-plugin dev` 已退出并清理临时令牌，或复制了过期路径；改用当前运行中 `dev` 进程输出的 `Verify with:` 命令。 |
| `multi: expected 2 detections, received ...` | 模型实际输出与 `fixtures/fixtures.json` 期望框、标签或容差不一致；先人工核对模型输出，再更新代码或样例期望。 |
| 离线环境下 `yoao-plugin build .` 构建后端拉包失败 | 预装 `setuptools>=68` 与 `wheel` 后改用 `yoao-plugin build --no-isolation .`。 |

## 后续进阶路径

- **本地独占 GPU 自检（`--qualify-local`）与受管 OCI 镜像离线构建**：见[CLI 检查与镜像打包](./cli-and-packaging)。
- **直连服务接入与对象存储图片主机放行**：见[从零编写兼容 HTTP 后端](../protocols/http-from-scratch#direct-registration)。
- **受管 GPU 生命周期、仲裁挑战与模型回流协议**：见[Inference Protocol v2](../protocols/inference-v2)。
- **管理员部署、权重授权与平台资格核验**：见[安装官方与自定义推理插件](../manage/inference-install)。
