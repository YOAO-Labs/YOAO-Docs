---
title: JavaScript / TypeScript SDK（@yoao/plugin-sdk）
description: 零运行时依赖的 @yoao/plugin-sdk 参考，区分 Node 根入口、浏览器 /contracts 与 Worker /sandbox，涵盖主题校验、工作台沙箱面板与签名信任要求
audience: [dev]
type: reference
status: stable
last_reviewed: 2027-01-01
---

# JavaScript / TypeScript SDK（`@yoao/plugin-sdk`）

`@yoao/plugin-sdk`（源码位于 [YOAO/packages/plugin-sdk-js](https://github.com/YOAO-Labs/YOAO/tree/dev/packages/plugin-sdk-js)）是零第三方运行时依赖的纯 ESM + `.d.ts` 插件开发包，同时面向 Node.js（`>=20`）、浏览器与沙箱 Web Worker。

## 三个导出入口与运行边界

按运行环境选择对应导出路径，避免把 `node:crypto` 等 Node 模块带入浏览器或 Worker 产物。

| 导入路径 | 运行环境 | 职责与主要符号 |
| --- | --- | --- |
| `@yoao/plugin-sdk` | Node.js（含 `node:crypto`） | 完整清单校验、Ed25519 清单签名与验签（`signPluginManifest`、`verifyPluginSignature`、`buildPluginSignaturePayload`）、鉴权辅助（`verifyBearerToken`、`readSecret`）、训练器摘要计算（`canonicalJsonDigest`、`trainerEntrypointDigest`）与 `yoao-plugin-js` CLI |
| `@yoao/plugin-sdk/contracts` | 浏览器 / 边缘 / Node（零 Node 全局依赖） | 纯契约常量与校验器（`validateManifest`、`validateThemeTokens`、`validateUiView`、`validateBoundedInputSchema`、`validateSandboxUiTree`、`validateTrainerCapabilities`、`encodeCanonicalJson`），打包时无需任何 Node polyfill |
| `@yoao/plugin-sdk/sandbox` | 沙箱 Web Worker / 浏览器（零 Node 全局依赖） | 工作台面板运行时（`createSandboxPanel`）、桥接版本兼容校验（`parseBridgeVersion`、`isBridgeVersionCompatible`）与沙箱 UI 树校验（`validateSandboxUiTree`、`validateSandboxSpec`） |

<!-- plugin-sdk-js:start -->

## 包信息与导出符号

- **包名**：`@yoao/plugin-sdk`（当前版本 `0.5.0`，Node.js `>=20.0.0`，License：MIT）
- **包类型**：零运行时依赖纯 ESM + `.d.ts`
- **导出入口**：`@yoao/plugin-sdk`、`@yoao/plugin-sdk/contracts`、`@yoao/plugin-sdk/sandbox`
- **CLI 命令**：`yoao-plugin-js`（`src/cli.mjs`，子命令：`validate`、`validate-theme`）

| 分类 | 导出符号 | 说明 |
| --- | --- | --- |
| 清单与协议常量 | `ALLOWED_ICON_EXTENSIONS`, `EXTENSION_MANIFEST_SCHEMA`, `FORMAT_ADAPTER_PROTOCOL_VERSION`, `INFERENCE_CAPABILITIES`, `INFERENCE_EXECUTION_MODES`, `INFERENCE_PROTOCOL_VERSION`, `INFERENCE_TASK_VALUES`, `INFERENCE_WIRE_PROTOCOL_VERSION`, `MAX_ICON_BYTES`, `TARGET_ARCH_VALUES`, `TARGET_DEVICE_VALUES`, `TARGET_EXECUTION_MODES`, `TARGET_OS_VALUES`, `validateCatalogArtifacts`, `validateManifest`, `validateSafeIconPath` | 校验 `yoao-extension-manifest/v1` 五类扩展点清单（`inference`、`trainer`、`format_adapter`、`theme`、`workbench`） |
| 声明式主题 | `validateThemeTokens` | 校验 `light`/`dark` 下 `--sc-*` 语义 CSS Token，阻止注入构造 |
| 鉴权辅助（Node） | `readSecret`, `verifyBearerToken` | 只读凭据及 `*_FILE` 读取，基于 `crypto.timingSafeEqual` 的恒定时间鉴权 |
| 清单签名与验签（Node） | `PLUGIN_SIGNATURE_ALGORITHM`, `PLUGIN_SIGNATURE_SCHEMA`, `buildPluginSignaturePayload`, `signPluginManifest`, `verifyPluginSignature` | Ed25519 清单签名负载构造、签名（`signPluginManifest`）与验签（`verifyPluginSignature`） |
| 工作台沙箱桥接 | `PLUGIN_UI_SANDBOX_ALLOWED_ACTIONS`, `PLUGIN_UI_SANDBOX_BASE_CAPABILITIES`, `PLUGIN_UI_SANDBOX_BRIDGE_MAJOR`, `PLUGIN_UI_SANDBOX_BRIDGE_MINOR`, `PLUGIN_UI_SANDBOX_BRIDGE_VERSION`, `PLUGIN_UI_SANDBOX_DATA_SOURCES`, `PLUGIN_UI_SANDBOX_ENTRY_FILENAME`, `PLUGIN_UI_SANDBOX_IMAGE_ANALYSIS_CAPABILITIES`, `PLUGIN_UI_SANDBOX_MAX_HOST_ACTIONS`, `PLUGIN_UI_SANDBOX_MAX_SCRIPT_BYTES`, `PLUGIN_UI_SANDBOX_MAX_SUMMARY_ATTRIBUTES`, `PLUGIN_UI_SANDBOX_MEDIA_TYPES`, `PLUGIN_UI_SANDBOX_NODE_TYPES`, `PLUGIN_UI_SANDBOX_SUMMARY_FIELD_NAMES`, `PLUGIN_UI_SANDBOX_SUPPORTED_CAPABILITIES`, `PLUGIN_UI_SANDBOX_TARGETS`, `PLUGIN_UI_SANDBOX_TREE_MAX_BYTES`, `PLUGIN_UI_SANDBOX_TREE_MAX_DEPTH`, `PLUGIN_UI_SANDBOX_TREE_MAX_NODES`, `PLUGIN_UI_SANDBOX_UI_PROTOCOL`, `createSandboxPanel`, `isBridgeVersionCompatible`, `parseBridgeVersion`, `validateSandboxEntryPath`, `validateSandboxSpec`, `validateSandboxUiTree` | Web Worker 面板运行时（`createSandboxPanel`）、桥接版本兼容与沙箱 UI 树校验（亦经 `/sandbox` 导出） |
| 声明式视图、提案与图片分析 | `PLUGIN_UI_IDENTIFIER_RE`, `UiViewValidationError`, `validatePluginUiIdentifier`, `PLUGIN_UI_ACTION_KINDS`, `PLUGIN_UI_CONTEXTS`, `PLUGIN_UI_MAX_INPUT_SCHEMA_BYTES`, `PLUGIN_UI_MAX_INPUT_SCHEMA_DEPTH`, `PLUGIN_UI_MAX_INPUT_SCHEMA_PROPERTIES`, `PLUGIN_UI_MAX_PANELS`, `PLUGIN_UI_MAX_PANEL_TITLE_LEN`, `PLUGIN_UI_MAX_PAYLOAD_BYTES`, `PLUGIN_UI_MAX_RPC_METHODS`, `PLUGIN_UI_MAX_TIMEOUT_MS`, `PLUGIN_UI_NODE_TYPES`, `PLUGIN_UI_PROPOSAL_PROTOCOL`, `PLUGIN_UI_RENDERERS`, `PLUGIN_UI_RPC_OUTPUT_KINDS`, `PLUGIN_UI_SLOTS`, `PLUGIN_UI_TONES`, `PLUGIN_UI_VIEW_MAX_DEPTH`, `PLUGIN_UI_VIEW_MAX_NODES`, `PLUGIN_UI_VIEW_PROTOCOL`, `actionBar`, `alert`, `focusAnnotation`, `form`, `invokeRpc`, `kvItem`, `kvList`, `markdown`, `metricItem`, `metricRow`, `section`, `seekFrame`, `table`, `tableColumn`, `tableRow`, `uiView`, `validateBoundedInputSchema`, `validatePluginUiManifest`, `validateUiView`, `FORBIDDEN_ATTRIBUTE_PATCH_KEYS`, `PLUGIN_UI_PROPOSAL_MAX_CANDIDATES`, `PLUGIN_UI_PROPOSAL_MAX_POLYGON_POINTS`, `bboxCandidate`, `patchSelectedAttributesBundle`, `polygonCandidate`, `proposeCandidatesBundle`, `PLUGIN_UI_HEATMAP_COLORMAPS`, `PLUGIN_UI_IMAGE_ANALYSIS_MAX_MODELS`, `PLUGIN_UI_IMAGE_ANALYSIS_MAX_OPTION_GROUPS`, `PLUGIN_UI_IMAGE_ANALYSIS_MAX_OPTIONS`, `PLUGIN_UI_IMAGE_ANALYSIS_MAX_TIMEOUT_MS`, `PLUGIN_UI_IMAGE_ANALYSIS_OUTPUT_TYPES`, `PLUGIN_UI_IMAGE_ANALYSIS_PROTOCOL` | `yoao-ui-view/v1`、`yoao-ui-proposal/v1` 与 `yoao-image-analysis/v1` 构造与校验辅助 |
| 训练器协议校验 | `PREVIEW_MAX_EDGE`, `PREVIEW_MAX_OUTPUTS`, `PREVIEW_MAX_OUTPUT_BOXES`, `PREVIEW_MAX_OUTPUT_BYTES`, `PREVIEW_MAX_POOL_BOXES`, `PREVIEW_MAX_POOL_BYTES`, `PREVIEW_MAX_POOL_PIXELS`, `PREVIEW_MAX_SOURCES`, `PREVIEW_MAX_SOURCE_BOXES`, `PREVIEW_MAX_SOURCE_BYTES`, `PREVIEW_MAX_SOURCE_PIXELS`, `PREVIEW_SEED_MAX`, `SHA256_PATTERN`, `TRAINER_PROTOCOL_VERSION`, `canonicalJsonDigest`, `trainerEntrypointDigest`, `validateConfigResult`, `validatePreviewReport`, `validatePreviewSpec`, `validateServingCompatibility`, `validateTrainEvent`, `validateTrainReceipt`, `validateTrainSpec`, `validateTrainerCapabilities` | 对应 `yoao-trainer/v1` 的静态/运行时契约校验 |

<!-- plugin-sdk-js:end -->

## 声明式主题校验（`theme`）

声明式主题不包含可执行脚本，仅包含 `manifest.json` 与语义 CSS Token 文件 `tokens.json`。

```sh
yoao-plugin init --type theme ./my-theme-plugin
npx --yes --package=@yoao/plugin-sdk yoao-plugin-js validate ./my-theme-plugin/manifest.json
npx --yes --package=@yoao/plugin-sdk yoao-plugin-js validate-theme ./my-theme-plugin/tokens.json
```

在项目内安装后可直接调用本地二进制：

```sh
npm install -D @yoao/plugin-sdk
npx yoao-plugin-js validate ./my-theme-plugin/manifest.json
npx yoao-plugin-js validate-theme ./my-theme-plugin/tokens.json
```

在浏览器或前端代码中进行纯契约校验时，从 `@yoao/plugin-sdk/contracts` 导入：

```ts
import {
  validateManifest,
  validateThemeTokens,
  validateUiView,
} from "@yoao/plugin-sdk/contracts";

const manifest = validateManifest({
  manifest_schema: "yoao-extension-manifest/v1",
  extension_point: "theme",
  plugin_id: "custom.theme.midnight",
  version: "0.1.0",
  publisher: "Custom Publisher",
  license: "MIT",
  protocol_version: "yoao-theme/v1",
  capabilities: ["dark"],
  extension: { theme_id: "midnight", tokens_file: "tokens.json" },
});

const tokens = validateThemeTokens({
  dark: { "--sc-bg": "#0b1120", "--sc-fg": "#f8fafc" },
});
```

## 工作台沙箱面板（`workbench`）

使用 Python 基础 CLI 初始化可构建的工作台面板工程，再用 Node 工具链完成打包、签名与校验：

```sh
yoao-plugin init --type workbench ./my-workbench-panel
cd ./my-workbench-panel
npm install
npm run build
npm run validate
```

脚手架生成的工程包含四个文件（故意不生成带占位符哈希的 `manifest.json`）：

- `package.json`：声明 `build`（`node build-panel.mjs`）、`validate`（`yoao-plugin-js validate dist/manifest.json`）与 `@yoao/plugin-sdk`、`esbuild` 开发依赖。
- `manifest.template.json`：`yoao-workbench/v1` 清单模板，不含占位 `sha256` 与 `size_bytes`。
- `src/panel.worker.mjs`：沙箱 Worker 源码，仅从 `@yoao/plugin-sdk/sandbox` 导入 `createSandboxPanel` 与 `PLUGIN_UI_SANDBOX_UI_PROTOCOL`。
- `build-panel.mjs`：在 Node 侧使用 `esbuild` 打包 `src/panel.worker.mjs` 为 `dist/panel.worker.js`，按真实字节计算 `sha256` 与 `size_bytes` 回填并校验 `dist/manifest.json`，使用 `@yoao/plugin-sdk` 的 `signPluginManifest` 生成 `dist/manifest.sig.json`，最后打包为 `dist/my-workbench-panel.zip`。

执行 `npm run build` 后，终端打印输出包路径、脚本字节数、`sha256` 与 `key_id`；执行 `npm run validate` 输出 `{"valid":true,"extension_point":"workbench",...}`。

## 本地签名与宿主安装信任 {#signing-and-trust}

工作台沙箱面板 ZIP 包内仅打包 `manifest.json`、`manifest.sig.json` 与 `panel.worker.js`，**私钥绝不写入 ZIP**。构建脚本区分两种签名方式：

| 签名模式 | 触发方式 | 生成的 `key_id` 与用途 | 宿主安装适用性 |
| --- | --- | --- | --- |
| 本地临时演示密钥 | 直接执行 `npm run build`（未传私钥参数或环境变量） | `ephemeral-demo`；每次构建随机生成 Ed25519 密钥对，私钥用完即弃，公钥另写到 `dist/ephemeral-public.pem`（不打入 ZIP） | 仅用于本机打包、校验与演示，无法支撑可验证的长期发布者身份与平滑升级 |
| 作者长期签名密钥 | `node build-panel.mjs --private-key ./author-ed25519.pem --key-id author-key` 或设置 `YOAO_PLUGIN_SIGNING_KEY_FILE`（可选 `YOAO_PLUGIN_SIGNING_KEY_ID`） | 作者指定的 `key_id`（缺省 `author-key`）；使用作者本地保管的 Ed25519 私钥签名 | 适用于交付与平台受管安装；对应的 Ed25519 公钥交由平台管理员登记为可信发布者 |

交付至 YOAO 平台安装时，还须满足以下宿主策略与角色要求（环境变量定义见[环境变量参考](/dev/reference/env-vars)）：

1. **宿主信任表与第三方策略**：平台通过 `PLUGIN_TRUSTED_PUBLISHER_KEYS_JSON`（格式 `{"<publisher>": ["<base64url-ed25519-pubkey>"]}`）校验可信发布者公钥，通过 `PLUGIN_REVOKED_KEY_FINGERPRINTS` 拦截已撤销密钥。默认 `PLUGIN_ALLOW_UNVERIFIED_THIRD_PARTY=true` 时，签名完整但发布者未登记的第三方包需在预检页人工确认风险后方可安装；当平台将其设为 `false` 时，宿主仅允许已登记在 `PLUGIN_TRUSTED_PUBLISHER_KEYS_JSON` 中的发布者通过安装。
2. **宿主按端开关**：Web 端与桌面端工作台沙箱默认关闭，管理员须分别启用 `PLUGIN_SANDBOX_WEB_ENABLED=true` 或 `PLUGIN_SANDBOX_DESKTOP_ENABLED=true`。
3. **审批与安装角色**：`YOAO_EDITION=team`（默认）仅允许 `super_admin` 审批安装；`YOAO_EDITION=personal` 允许 `project_admin` 审批安装。标注员与审核员不能安装或审批工作台插件。
4. **签名完整性**：宿主在 `/api/v1/workbench-plugins/preflight`、安装及每次加载前重新核验 `manifest.json`、`manifest.sig.json` 与 `panel.worker.js` 的摘要和权限快照。任何修改都必须重新运行构建与签名。

## 清单、声明式视图与主题校验边界

- `validateManifest` 覆盖全部五类扩展点清单（`inference`、`trainer`、`format_adapter`、`theme`、`workbench`），与 Python 端 `yoao-plugin-sdk` 保持同源规则。推理清单要求显式声明 `execution_mode`，按系统、架构与设备（`cpu`、`cuda`、`mps`，拒绝 `rocm`）校验 `extension.runtime_targets[]`、`uv_venv` 的 `weight_plan` 摘要与模型覆盖关系，并校验包内相对图标路径（`validateSafeIconPath`）；`format_adapter` 仅接受 `yoao-format-adapter/stdio-v1`，要求必填 `entrypoint`、禁止 `artifact` 与 `allowed_egress_hosts`；`workbench` 要求 `yoao-workbench/v1`、`workbench_panel`、带沙箱的 `webview` 面板与 `task_summary` 数据源，禁止声明 `extension`、`entrypoint`、`resource`、`artifact` 与后端 RPC。
- 声明式只读视图辅助（`uiView`、`section`、`kvList`、`table`、`metricRow`、`form`、`actionBar`、`alert`、`markdown`、`focusAnnotation`、`seekFrame`、`invokeRpc`、`validateUiView`）与独立提案构造辅助（`bboxCandidate`、`polygonCandidate`、`proposeCandidatesBundle`、`patchSelectedAttributesBundle`）均通过 `@yoao/plugin-sdk/contracts` 零 Node 依赖导出，与 Python SDK 产出字节等价的 `yoao-ui-view/v1` 和 `yoao-ui-proposal/v1` JSON，并在本地校验节点闭合表、深度/数量上限、归一化几何边界、受保护属性键及禁止视图节点承载写指令（最终仍以平台网关校验为准）。
- `validateThemeTokens` 强制仅允许以 `--sc-` 开头的 CSS 变量，每个模式定义 1 至 256 项，值长度不超过 128 字符，允许颜色字面量（hex、`rgb`/`rgba`/`hsl`/`hsla`/`oklch`）或常规尺寸（`px`/`rem`/`em`/`%`/`0`），显式拒绝 `url(`、`expression(`、`javascript:`、`@import`、`;`、`{`、`}`、`<`、`>`。

## 工作台图片分析

使用支持桥协议 `1.1` 的 `@yoao/plugin-sdk/sandbox`。受管推理面板声明 `image_analysis`、`image.analyze_read_only` 和 `overlay.heatmap_2d`，把分析方法声明为只读 `image_analysis_heatmap`，不要把它放入 `methods` 或设成 `initial_method`。只做分析的面板只声明图片上下文。混合面板在视频任务中仍可提供普通操作，但不能发起图片分析。

通过 `createSandboxPanel` 返回 `analyze_image` 宿主按钮，指定已授权的 `model_id` 和可选 `target`。宿主显示动作与目标模型，用户点击才发图；面板只收到结果摘要。渲染时省略 `heatmap_display` 表示不改变叠加层，显式返回 `heatmap_display: null` 表示清除。换模型或分析目标时无需等下一次分析，旧结果立即失效。

## 命令行与测试

可在 `YOAO` 主仓的 `packages/plugin-sdk-js` 目录通过 Node.js（`>=20`）直接执行测试或 CLI：

```sh
# 在 YOAO/packages/plugin-sdk-js 目录运行原生测试
node --test test/*.test.mjs

# 从源码直接调用 CLI
node ./src/cli.mjs validate ./manifest.json
node ./src/cli.mjs validate-theme ./tokens.json
```

## 相关页面

- [Plugin-SDK 概览](./)
- [Extension Manifest v1](../protocols/extension-manifest)
- [格式适配器与主题规范](../protocols/notification-format-theme)
- [CLI 检查与镜像打包](./cli-and-packaging)
