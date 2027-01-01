---
title: Plugin-SDK 概览
description: 按插件作者验收组织的 Plugin-SDK 入口，覆盖五类扩展点选型、可复制默认路径、预期结果与常见失败修复
audience: [dev]
type: explanation
status: stable
last_reviewed: 2027-01-01
---

# Plugin-SDK（插件开发套件）

Plugin-SDK 是面向 YOAO 插件作者的多语言开发与本地验收套件，源码维护在 [YOAO/packages/plugin-sdk-python](https://github.com/YOAO-Labs/YOAO/tree/dev/packages/plugin-sdk-python) 与 [YOAO/packages/plugin-sdk-js](https://github.com/YOAO-Labs/YOAO/tree/dev/packages/plugin-sdk-js)。基于统一的 `yoao-extension-manifest/v1` 清单规范，两个独立分发包（PyPI `yoao-plugin-sdk` 与 npm `@yoao/plugin-sdk`）覆盖全部五类扩展点：`inference`、`trainer`、`format_adapter`、`theme` 与 `workbench`。

## 我要做什么，用什么

先按目标选定对应包和入口，再按下方验收路径在本地跑通首轮自检。

| 我要做什么 | 使用的工具或入口 | 文档入口 |
| --- | --- | --- |
| 调用平台 REST / WebSocket API（项目、任务、标注、导出等自动化） | `yoao-sdk`（Python 客户端与 `yoao` CLI / TUI） | [Platform API SDK](/sdk/) |
| 在平台上安装、核验、启停或升级已交付的插件 | `yoao-sdk[plugins]`（`yoao plugins` CLI）或插件市场 | [安装与运行管理](/plugins/manage/) · [yoao plugins](/sdk/cli#yoao-plugins) |
| 开发自定义推理插件（`inference`，`yoao-inference/v2`） | `yoao-plugin-sdk[inference]`（`yoao-plugin init` / `dev` / `check` / `build`） | [快速开发推理插件](./inference-quickstart) |
| 开发自定义训练器或格式适配器插件（`trainer` / `format_adapter`） | `yoao-plugin-sdk` 基础包（`yoao-plugin init` / `validate` / `trainer check` / `format check`） | [开发自定义训练器插件](./trainer-quickstart) · [CLI 检查与镜像打包](./cli-and-packaging) |
| 开发工作台沙箱面板（`workbench`，`yoao-workbench/v1`） | `yoao-plugin init --type workbench` + `@yoao/plugin-sdk/sandbox`（Worker 运行时）与 `@yoao/plugin-sdk`（Node 打包签名） | [JS / TypeScript SDK](./javascript) |
| 在浏览器做纯契约校验（零 Node 依赖）或校验声明式主题（`theme`） | `@yoao/plugin-sdk/contracts`（浏览器安全校验）与 `yoao-plugin-js`（`validate` / `validate-theme`） | [JS / TypeScript SDK](./javascript) |

`yoao-plugin-sdk` 不锁定 PyTorch、TorchVision 或 OpenCV 版本。除 `[inference]` 与 `[inference-runtime]` 依赖 `yoao-sdk[protocol]` 外，其余功能均无需安装 `yoao-sdk`。

<div class="doc-card-grid cols-3">
  <DocLinkCard title="Python SDK 参考" desc="yoao-plugin-sdk 基础包、6 个可选 extra 与共享运行时" href="/plugins/sdk/python" />
  <DocLinkCard title="JS / TypeScript SDK" desc="Node、浏览器 /contracts 与 Worker /sandbox 三入口及签名信任" href="/plugins/sdk/javascript" />
  <DocLinkCard title="CLI 检查与镜像打包" desc="yoao-plugin、yoao-plugin-js、本地 GPU 自检与 OCI 构建规范" href="/plugins/sdk/cli-and-packaging" />
</div>

## 五类扩展点本地验收路径

下面的五条默认路径均无需先启动平台即可在本地完成首次验收。替换示例代码后，用同一套命令重复验证。

### 1. 推理插件（`inference`，`yoao-inference/v2`）

**默认路径**

```sh
python -m pip install "yoao-plugin-sdk[inference]"
yoao-plugin init --type inference --example ./my-detector-plugin
yoao-plugin validate ./my-detector-plugin/manifest.json
python -m pip install --no-deps ./my-detector-plugin

# 终端 1：启动本地 CPU 开发服务（仅监听 127.0.0.1，不打印令牌原文）
cd ./my-detector-plugin
yoao-plugin dev --entrypoint my-color-region-plugin --device cpu --port 8000

# 终端 2：复制终端 1 输出的 Verify with 命令执行契约验收
YOAO_PLUGIN_TOKEN_FILE=/tmp/.../token yoao-plugin check --url http://127.0.0.1:8000 --fixtures ./fixtures/fixtures.json

# 构建可分发 wheel（默认使用 PEP 517 隔离构建）
yoao-plugin build .
```

- **预期结果**：`init --example` 生成 `manifest.json`、`pyproject.toml`、`my_color_region_plugin.py` 与 `fixtures/{fixtures.json,multi.png,empty.png}`。`yoao-plugin dev` 预热成功后输出 `Token file: ...` 与可直接复制的 `Verify with:` 命令，并在退出时自动清理临时目录与令牌文件。`yoao-plugin check` 退出码为 `0` 且输出 JSON 中 `checks` 全部为 `true`。`yoao-plugin build .` 在 `dist/` 生成 `.whl` 并打印 SHA-256。
- **宿主与角色前提**：本地验收仅需 Python `>=3.10` 和 `yoao-plugin-sdk[inference]`（已包含 `build>=1.2,<2`）。接入平台需 `super_admin` 连接直连服务或部署受管实例，`team` 版下由 `project_admin` 为兼容项目启用。直连服务须配置 `YOAO_PLUGIN_TOKEN_FILE` 并放行对象存储图片主机名。
- **常见失败与修复**：
  - 提示 `'dev' requires optional inference dependencies`：安装的是基础包，改执行 `python -m pip install "yoao-plugin-sdk[inference]"`。
  - 提示 `installed console script 'my-color-region-plugin' was not found`：先在当前虚拟环境执行 `python -m pip install --no-deps ./my-detector-plugin`。
  - `yoao-plugin check` 报 `403` 或提示 `/setup accepted a request without a token`：确认复制了当前 `yoao-plugin dev` 实例输出的 `YOAO_PLUGIN_TOKEN_FILE`，重启服务后旧临时令牌文件会失效。
  - 离线环境执行 `yoao-plugin build .` 失败：在已预装 `setuptools>=68` 和 `wheel` 的环境中追加 `--no-isolation`。

完整教程见[快速开发推理插件](./inference-quickstart)；若从裸 HTTP 框架起步，见[从零编写兼容 HTTP 后端](../protocols/http-from-scratch)。

### 2. 训练器插件（`trainer`，`yoao-trainer/v1`）

**默认路径**

```sh
python -m pip install yoao-plugin-sdk
yoao-plugin init --type trainer --example ./my-trainer-plugin
yoao-plugin validate ./my-trainer-plugin/manifest.json
python -m pip install --no-deps ./my-trainer-plugin
yoao-plugin trainer check --manifest ./my-trainer-plugin/manifest.json --preview
```

- **预期结果**：`validate` 输出 `{"valid": true, "extension_point": "trainer", ...}`。`yoao-plugin trainer check` 退出码为 `0` 且输出规范 JSON 报告（`passed: true`），在临时只读数据集上完成 `manifest`、`describe`、`validate-config`、`train`、`input-membership.json`、`SIGTERM` 取消收据和 CPU-only `preview` 校验。
- **宿主与角色前提**：本地验收仅需基础包 `yoao-plugin-sdk`，无需 `yoao-sdk` 或 PyTorch。上线平台需 `super_admin` 发起在线执行器试训（`POST /api/v1/admin/trainer-plugins/trials`）并启用。
- **常见失败与修复**：
  - 找不到清单中声明的 `entrypoint` 可执行脚本：先执行 `python -m pip install --no-deps ./my-trainer-plugin`（默认走 PEP 517 隔离构建，无需提前在环境中安装 `setuptools` 或 `wheel`）。
  - 纯 CPU CI 环境中 GPU 训练器无法执行真实 `train`：为 `yoao-plugin trainer check` 增加 `--skip-train`，继续守卫 `manifest`、`describe` 与 `validate-config`。
  - `describe` 或 `preview` 检查失败并提示 CUDA 已初始化：把框架和 CUDA 导入移到 `train()` 内部延迟执行，不要在模块顶层导入 `torch`。

完整教程见[开发自定义训练器插件](./trainer-quickstart)。

### 3. 格式适配器插件（`format_adapter`，`yoao-format-adapter/stdio-v1`）

**默认路径**

```sh
python -m pip install yoao-plugin-sdk
yoao-plugin init --type format_adapter ./my-format-plugin
yoao-plugin validate ./my-format-plugin/manifest.json
yoao-plugin format check ./my-format-plugin
```

- **预期结果**：`init` 直接生成可运行工程（`manifest.json`、`pyproject.toml`、`src/<pkg>/adapter.py` 与 `tests/test_adapter.py`）。`yoao-plugin format check` 退出码为 `0` 且输出 JSON 报告（`passed: true`），依次通过 `manifest`、`entrypoint`、`render_export` 与 `parse_import` 真实 stdio 子进程探针。
- **宿主与角色前提**：本地验收仅需基础包 `yoao-plugin-sdk`，无需预先安装插件包（`format check` 自动将 `<dir>/src` 注入子进程 `PYTHONPATH`）。上线平台需 `super_admin` 上传或暂存包并确认安装，且宿主须具备无网隔离后端（Linux `unshare`/`bwrap`、macOS Seatbelt、Windows AppContainer 或在线 Runner 容器）。
- **常见失败与修复**：
  - 探针报 `stdout` 出现非协议内容：在适配器中统一使用 `run_stdio_adapter(parse_import=..., render_export=...)`（执行期间自动将 `sys.stdout` 重定向至 `stderr`），或手动将日志写入 `sys.stderr`。
  - `validate` 拒绝 `artifact`、`allowed_egress_hosts` 或 `format_id`：`stdio-v1` 插件禁止声明容器制品和出网主机，且 `format_id` 不得占用内置格式名（`yolo`、`coco`、`png-mask`、`mot`、`native-json`）。
  - `entrypoint` 校验失败：入口数组首项禁止 `sh`/`bash` 或 `python -c`，保持 `["python", "-m", "<pkg>.adapter"]` 或已安装可执行文件。

协议细则见[格式适配器协议](../protocols/notification-format-theme#格式适配器协议)。

### 4. 声明式主题插件（`theme`，`yoao-theme/v1`）

**默认路径**

```sh
python -m pip install yoao-plugin-sdk
yoao-plugin init --type theme ./my-theme-plugin
yoao-plugin validate ./my-theme-plugin/manifest.json
npx --yes --package=@yoao/plugin-sdk yoao-plugin-js validate ./my-theme-plugin/manifest.json
npx --yes --package=@yoao/plugin-sdk yoao-plugin-js validate-theme ./my-theme-plugin/tokens.json
```

- **预期结果**：清单校验输出 `{"valid":true,"extension_point":"theme",...}`，`validate-theme` 输出 `{"valid":true,"modes":["light","dark"]}`，退出码均为 `0`。
- **宿主与角色前提**：本地校验需 Node.js `>=20`（运行 `yoao-plugin-js`）。平台所有已登录成员均可自助启用个人主题，也可由 `super_admin` 通过自定义目录或 URL 导入发布。
- **常见失败与修复**：
  - `validate-theme` 报 `INVALID`：所有变量名必须以 `--sc-` 开头（每个模式 1 至 256 项），值长度不超过 128 字符，仅允许合法颜色字面量或常规尺寸单位，禁止 `url(`、`@import`、`;`、`{`、`}`、`<`、`>`。
  - 明暗模式缺失：`manifest.json` 声明 `light` 或 `dark` 能力时，确保 `tokens.json` 包含对应顶层键且 `extension.tokens_file` 路径准确。

协议细则见[声明式主题规范](../protocols/notification-format-theme#声明式主题规范)。

### 5. 工作台沙箱面板插件（`workbench`，`yoao-workbench/v1`）

**默认路径**

```sh
python -m pip install yoao-plugin-sdk
yoao-plugin init --type workbench ./my-workbench-panel
cd ./my-workbench-panel
npm install
npm run build
npm run validate
```

- **预期结果**：`init` 生成 `package.json`、`manifest.template.json`、`src/panel.worker.mjs` 与 `build-panel.mjs`（不生成带占位符的 `manifest.json`）。`npm run build` 打包出 `dist/panel.worker.js`，按真实产物回填 `sha256` 与 `size_bytes` 写入 `dist/manifest.json`，生成 `dist/manifest.sig.json` 与 `dist/my-workbench-panel.zip`（默认临时签名模式下另写出 `dist/ephemeral-public.pem`，私钥绝不打入 ZIP）。`npm run validate` 输出 `{"valid":true,"extension_point":"workbench",...}`，退出码为 `0`。
- **宿主与角色前提**：本地构建需 Node.js `>=20`、`npm` 与系统 `zip` 命令。平台宿主默认关闭沙箱端开关，需按端开启 `PLUGIN_SANDBOX_WEB_ENABLED=true` 或 `PLUGIN_SANDBOX_DESKTOP_ENABLED=true`；`team` 版由 `super_admin` 审批安装，`personal` 版允许 `project_admin` 审批安装。本地默认生成的 `ephemeral-demo` 签名仅适合本机验证；交付安装时须改用作者长期 Ed25519 私钥签名，并由管理员按需在宿主登记发布者公钥（详见[本地签名与宿主安装信任](./javascript#signing-and-trust)）。
- **常见失败与修复**：
  - 提示找不到 `manifest.json`：先运行 `npm run build` 生成带真实摘要的 `dist/manifest.json`，再执行 `npm run validate`。
  - 提示找不到 `esbuild` 或 `zip`：先运行 `npm install`（或通过 `ESBUILD_BINARY_PATH` 指定 `esbuild` 路径），并确认 `zip` 命令在 `PATH` 中可用。
  - Worker 打包时报 `node:crypto` 或 Node 全局不可用：Worker 代码只能从 `@yoao/plugin-sdk/sandbox` 或 `@yoao/plugin-sdk/contracts` 导入，不要导入 Node 根入口 `@yoao/plugin-sdk`。
  - 宿主预检拒绝未信任发布者或签名不匹配：不要使用 `ephemeral-demo` 临时包上线，改用 `--private-key` / `YOAO_PLUGIN_SIGNING_KEY_FILE` 重新构建签名，并确保打包后未修改 `dist/manifest.json` 或 `dist/panel.worker.js`。

## 进阶文档

作者本地验收通过后，按交付形态转入对应进阶文档：

- **GPU 准入、受管生命周期与离线容器构建**：见[CLI 检查与镜像打包](./cli-and-packaging)、[Inference Protocol v2](../protocols/inference-v2) 与[安装官方与自定义推理插件](../manage/inference-install)。
- **共享运行时、受控模型回流与性能采样参数**：见[Python SDK 参考](./python) 与[官方插件目录](../official/)。
- **跨仓 SDK 发布与联合 CI**：见[发布流程（SDK 发布与下游更新）](/dev/release#sdk-rollout)。
