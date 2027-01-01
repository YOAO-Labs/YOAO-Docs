---
title: JavaScript / TypeScript SDK（@yoao/plugin-sdk）
description: 零运行时依赖的 Node.js >=20 插件 SDK，提供清单校验、声明式主题 Token 校验与 Trainer 契约验证
audience: [dev]
type: reference
status: stable
last_reviewed: 2027-01-01
---

# JavaScript / TypeScript SDK（`@yoao/plugin-sdk`）

`@yoao/plugin-sdk`（源码位于 `YOAO/packages/plugin-sdk-js/`）是零第三方运行时依赖的 Node.js（`>=20`）ESM 与 TypeScript 类型声明包，覆盖清单元校验、声明式 `--sc-*` 主题验证、训练器协议验证与 Bearer 鉴权辅助。

<!-- plugin-sdk-js:start -->

## 包信息与导出符号

- **包名**：`@yoao/plugin-sdk`（当前版本 `0.5.0`，Node.js `>=20.0.0`，License：MIT）
- **包类型**：零运行时依赖纯 ESM + `.d.ts`
- **CLI 命令**：`yoao-plugin-js`（`src/cli.mjs`，子命令：`validate`、`validate-theme`）

| 分类 | 导出符号 | 说明 |
| --- | --- | --- |
| 清单与协议常量 | `ALLOWED_ICON_EXTENSIONS`, `EXTENSION_MANIFEST_SCHEMA`, `FORMAT_ADAPTER_PROTOCOL_VERSION`, `INFERENCE_CAPABILITIES`, `INFERENCE_EXECUTION_MODES`, `INFERENCE_PROTOCOL_VERSION`, `INFERENCE_TASK_VALUES`, `INFERENCE_WIRE_PROTOCOL_VERSION`, `MAX_ICON_BYTES`, `TARGET_ARCH_VALUES`, `TARGET_DEVICE_VALUES`, `TARGET_EXECUTION_MODES`, `TARGET_OS_VALUES`, `validateCatalogArtifacts`, `validateManifest`, `validateSafeIconPath` | 校验 `yoao-extension-manifest/v1` 四类扩展点清单（含 `yoao-format-adapter/stdio-v1` 与推理 `container`/`uv_venv`/`direct` 模式） |
| 声明式主题 | `validateThemeTokens` | 校验 `light`/`dark` 下 `--sc-*` 语义 CSS Token，阻止注入构造 |
| 鉴权辅助 | `readSecret`, `verifyBearerToken` | 只读凭据及 `*_FILE` 读取，基于 `crypto.timingSafeEqual` 的恒定时间鉴权 |
| 训练器协议校验 | `PREVIEW_MAX_EDGE`, `PREVIEW_MAX_OUTPUTS`, `PREVIEW_MAX_OUTPUT_BOXES`, `PREVIEW_MAX_OUTPUT_BYTES`, `PREVIEW_MAX_POOL_BOXES`, `PREVIEW_MAX_POOL_BYTES`, `PREVIEW_MAX_POOL_PIXELS`, `PREVIEW_MAX_SOURCES`, `PREVIEW_MAX_SOURCE_BOXES`, `PREVIEW_MAX_SOURCE_BYTES`, `PREVIEW_MAX_SOURCE_PIXELS`, `PREVIEW_SEED_MAX`, `SHA256_PATTERN`, `TRAINER_PROTOCOL_VERSION`, `canonicalJsonDigest`, `trainerEntrypointDigest`, `validateConfigResult`, `validatePreviewReport`, `validatePreviewSpec`, `validateServingCompatibility`, `validateTrainEvent`, `validateTrainReceipt`, `validateTrainSpec`, `validateTrainerCapabilities` | 对应 `yoao-trainer/v1` 的静态/运行时契约校验 |

<!-- plugin-sdk-js:end -->

## 导入与使用示例

```js
import { validateManifest, validateThemeTokens } from "@yoao/plugin-sdk";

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

## 清单与主题 Token 校验边界

- `validateManifest` 覆盖全部四类扩展点清单，与 Python 端 `yoao-plugin-sdk` 保持同源规则。推理清单要求显式声明 `execution_mode`，按系统、架构与设备（含 `mps`）校验 `extension.runtime_targets[]`、`uv_venv` 的 `weight_plan` 摘要与模型覆盖关系，并校验包内相对图标路径（`validateSafeIconPath`）；对 `format_adapter` 仅接受 `FORMAT_ADAPTER_PROTOCOL_VERSION`（`"yoao-format-adapter/stdio-v1"`），要求必填 `entrypoint`、禁止 `artifact` 与 `allowed_egress_hosts`，并校验分方向 `import`/`export` 选项 Schema、`accept` 文件类型与分组约束。
- 对推理插件校验可选顶层 `ui`（面板上下文白名单、互斥的 `methods` 与 `proposal_methods`、只读与 `proposal_bundle` 方法签名以及有界 `input_schema`）。
- 声明式只读视图辅助（`uiView`、`section`、`kvList`、`table`、`metricRow`、`form`、`actionBar`、`alert`、`markdown`、`focusAnnotation`、`seekFrame`、`invokeRpc`、`validateUiView`）与独立的提案构造辅助（`bboxCandidate`、`polygonCandidate`、`proposeCandidatesBundle`、`patchSelectedAttributesBundle`）均无需 React 或宿主依赖，与 Python SDK 产出字节等价的 `yoao-ui-view/v1` 和 `yoao-ui-proposal/v1` JSON，并在本地校验节点闭合表、深度/数量上限、归一化几何边界、受保护属性键及禁止视图节点承载写指令（仍以平台网关校验为准）。
- `validateThemeTokens` 强制仅允许以 `--sc-` 开头的 CSS 变量，每个模式定义 1 至 256 项，值长度不超过 128 字符，允许颜色字面量（hex、`rgb`/`rgba`/`hsl`/`hsla`/`oklch`）或常规尺寸（`px`/`rem`/`em`/`%`/`0`），显式拒绝 `url(`、`expression(`、`javascript:`、`@import`、`;`、`{`、`}`、`<`、`>`。

## 工作台图片分析

使用支持桥协议 `1.1` 的 `@yoao/plugin-sdk/sandbox`。受管推理面板声明 `image_analysis`、`image.analyze_read_only` 和 `overlay.heatmap_2d`，把分析方法声明为只读 `image_analysis_heatmap`，不要把它放入 `methods` 或设成 `initial_method`。只做分析的面板只声明图片上下文。混合面板在视频任务中仍可提供普通操作，但不能发起图片分析。

通过 `createSandboxPanel` 返回 `analyze_image` 宿主按钮，指定已授权的 `model_id` 和可选 `target`。宿主显示动作与目标模型，用户点击才发图；面板只收到结果摘要。渲染时省略 `heatmap_display` 表示不改变叠加层，显式返回 `heatmap_display: null` 表示清除。换模型或分析目标时无需等下一次分析，旧结果立即失效。

## 命令行与测试

可直接从 npm 安装（`npm install @yoao/plugin-sdk`），或在 [YOAO 主仓源码](https://github.com/YOAO-Labs/YOAO/tree/dev/packages/plugin-sdk-js)的 `packages/plugin-sdk-js` 目录直接通过 Node.js（`>=20`）运行 `node ./src/cli.mjs`：

```sh
# 从 npm 安装依赖包（本地安装到 ./node_modules/.bin）
npm install @yoao/plugin-sdk

# 通过 npx 调用本地 CLI 校验清单或主题 Token 文件（全局安装后可直接运行 yoao-plugin-js）
npx yoao-plugin-js validate ./manifest.json
npx yoao-plugin-js validate-theme ./tokens.json

# 在 YOAO/packages/plugin-sdk-js 目录运行原生测试
node --test test/*.test.mjs
```

## 相关页面

- [Extension Manifest v1](../protocols/extension-manifest)
- [格式适配器与主题规范](../protocols/notification-format-theme)
- [CLI 检查与镜像打包](./cli-and-packaging)
