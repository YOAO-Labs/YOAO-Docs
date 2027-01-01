---
title: CLI 检查与镜像打包
description: yoao-plugin（Python）与 yoao-plugin-js（Node.js）命令行全参考、本地 GPU 自检与受控容器镜像构建规范
audience: [dev]
type: reference
status: stable
last_reviewed: 2027-01-01
---

# CLI 检查与镜像打包

Plugin-SDK 提供两个互补的 CLI 工具：`yoao-plugin`（来自 Python 包 `yoao-plugin-sdk`）与 `yoao-plugin-js`（来自 Node.js 包 `@yoao/plugin-sdk`）。两者负责本地开发、构建与离线契约校验；生产环境下向平台注册安装请使用 Core SDK 的 `yoao plugins`（见[CLI 参考](/sdk/cli#yoao-plugins)）。

## `yoao-plugin` 命令参考

### 基础命令（默认可用，仅需 `pydantic>=2.5`）

| 命令 | 说明与主要参数 |
| --- | --- |
| `yoao-plugin version` | 输出当前安装的 `yoao-plugin-sdk` 版本号 |
| `yoao-plugin validate <manifest_path>` | 校验 `yoao-extension-manifest/v1` JSON 文件（覆盖全部五类扩展点，禁止重复键、`NaN`/`Infinity` 与非法能力组合） |
| `yoao-plugin init --type <point> [--example] <dir>` | 初始化指定扩展点工程（`<point>` 支持 `inference`、`trainer`、`format_adapter`、`theme`、`workbench`）。`format_adapter` 与 `workbench` 默认生成可直接运行或构建的工程；`inference` 与 `trainer` 加 `--example` 生成可运行示例包（其中 `inference --example` 同时生成 `fixtures/{fixtures.json,multi.png,empty.png}`） |
| `yoao-plugin format check <package_dir>` | 离线校验 `yoao-format-adapter/stdio-v1` 格式适配器包：依次执行 `manifest`、`entrypoint`、`render_export` 与 `parse_import` 真实 stdio 子进程探针（含分片与路径冲突检查），支持 `--timeout`（默认 `15.0` 秒）与 `--report <json>` |
| `yoao-plugin trainer check` | 离线校验 `yoao-trainer/v1` 训练器契约：支持 `--manifest`（未传 `--entrypoint` 时默认读取清单入口）、`--entrypoint`、`--arg`、`--skip-train`、`--preview`、`--timeout`（默认 `60` 秒）与 `--report <json>` |

### 推理作者命令（需安装 `yoao-plugin-sdk[inference]`）

| 命令 | 说明与主要参数 |
| --- | --- |
| `yoao-plugin dev` | 在 `127.0.0.1` 启动隔离开发服务并预热默认模型：`--entrypoint`、`--device`、`--port`（默认 `8000`）、可选 `--fixtures`，透传 `serve` 参数置于 `--` 之后。命令自动在临时目录创建权限 `0600` 的 `YOAO_PLUGIN_TOKEN_FILE`，就绪后打印 `Token file:` 与可直接复制的 `Verify with:` 命令（不打印令牌原文），退出时自动清理 |
| `yoao-plugin check` | 在线契约检查：`--url`、`--fixtures`（可选 `--report`），令牌经 `YOAO_PLUGIN_TOKEN_FILE` 读取；或使用 `--qualify-local` 执行本地独占 GPU 自检（见下文进阶章节） |
| `yoao-plugin build` | 不传镜像参数时默认执行 PEP 517 隔离 wheel 构建（`python -m build --wheel`）并打印 SHA-256（离线环境预装构建依赖后可附加 `--no-isolation`）；传入 `--base-image`、`--wheelhouse`、`--requirements-lock`、`--entrypoint`、`--tag`（可选 `--push`）时构建离线锁定 OCI 镜像 |

## `yoao-plugin-js` 命令参考

需 Node.js `>=20.0.0`，零第三方运行时依赖：

```sh
npx --yes --package=@yoao/plugin-sdk yoao-plugin-js validate ./manifest.json
npx --yes --package=@yoao/plugin-sdk yoao-plugin-js validate-theme ./tokens.json
```

在 `YOAO` 主仓中可直接通过源码执行：

```sh
node packages/plugin-sdk-js/src/cli.mjs validate ./manifest.json
node packages/plugin-sdk-js/src/cli.mjs validate-theme ./tokens.json
```

工作台沙箱面板（`workbench`）使用脚手架内的 `npm run build` 打包并签署 `dist/manifest.json`、`dist/manifest.sig.json` 与 `dist/<slug>.zip`，再用 `npm run validate`（调用 `yoao-plugin-js validate dist/manifest.json`）完成本地校验；签名密钥与宿主信任策略见[本地签名与宿主安装信任](./javascript#signing-and-trust)。

## 进阶：本地独占 GPU 自检（`--qualify-local`）

具备 `probe` / `qualification-server` 钩子的 GPU 推理插件，可在开发机执行本地独占 GPU 自检，验证缺损资产拒止、设备绑定、双轮推理显存释放与签名排空/取消行为：

```sh
yoao-plugin check --qualify-local \
  --entrypoint your-gpu-provider \
  --fixtures ./fixtures/fixtures.json \
  --device cuda:0 \
  --gpu-uuid GPU-实际设备UUID \
  --asset-dir ./assets \
  --exclusive-gpu \
  --report ./local-gpu-evidence.json
```

该命令输出 JSON 中固定包含 `"platform_managed_qualified": false`，仅用于作者本地回归验证，不代替平台管理员审核的托管资格报告。

## OCI 容器构建与上线规范

向平台交付容器运行模式的插件镜像（适用于 `inference` 与 `trainer`；`format_adapter` 以无网 stdio 包交付、`workbench` 以签名 ZIP 交付，均不构建 OCI 镜像）时，须满足以下规范：

1. **不可变基础镜像与离线安装**：在 `--base-image` 中固定 `@sha256:...` 摘要；pip 安装阶段使用完整 `--wheelhouse` 与包含 `--require-hashes` 的 `--requirements-lock`，禁止构建期联网拉包或 editable 安装。
2. **清单与图标内嵌标签**：Dockerfile 必须声明与文件字节一致的 `LABEL io.yoao.plugin.manifest='<单行紧凑 JSON>'`，方便 `yoao plugins inspect-image` 读取和审计；若清单声明了 `icon`，须同步打包图标文件并写入 `LABEL io.yoao.plugin.icon='<base64-of-icon-bytes>'`。
3. **非 root 与只读安全运行**：声明非 root `USER`（如 `USER 10001:10001` 或 `USER node`）；推理插件写入目录统一指向 `YOAO_PLUGIN_DATA_DIR`（默认 `/var/lib/yoao-inference`），令牌统一经 `YOAO_PLUGIN_TOKEN_FILE` 注入，训练器遵循 `--network=none` 只读数据挂载。
4. **源码快照（`uv_venv`）交付与平台准入**：无 Docker 场景下的推理与训练器插件可在 `manifest.json` 声明 `extension.runtime_targets[]`（或训练器 `target_artifacts`）并提交 `pyproject.toml` 与 `uv.lock`，由部署器按固定提交执行 `uv sync --locked`。容器镜像构建完成后记录不可变 RepoDigest（`@sha256:...`），再按[安装推理插件](../manage/inference-install)或[注册训练器插件](../manage/trainer-install)完成管理员上线。

SDK 包本身的跨仓发布与联合 CI 流程由主仓维护，见[发布流程（SDK 发布与下游更新）](/dev/release#sdk-rollout)。
