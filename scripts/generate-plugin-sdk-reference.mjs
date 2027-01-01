#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emitGenerated } from "./_emit.mjs";
import { DOCS_ROOT, resolveYoaoRepoRoot } from "./_repo-root.mjs";

const PY_TARGET = resolve(DOCS_ROOT, "plugins/sdk/python.md");
const JS_TARGET = resolve(DOCS_ROOT, "plugins/sdk/javascript.md");

const EXTRA_NOTES = {
  "inference-runtime":
    "`yoao_plugin_sdk.inference.runtime`（LRU 池、追踪会话、受管 GPU 生命周期、`plugin_service`）",
  inference:
    "`DetectionProvider` / `create_detection_app` 作者接口与 `dev` / `check` / `build` 命令",
  mask: "`yoao_plugin_sdk.inference.mask_utils`（掩码转多边形、COCO RLE、交互提示适配）",
  qualification: "`yoao_plugin_sdk.inference.runtime.qualification_http`（环回准入验证辅助）",
  trainer: "声明训练器扩展点依赖边界",
  format: "声明格式适配器扩展点依赖边界",
};

const JS_EXPORT_GROUPS = [
  {
    category: "清单与协议常量",
    from: ["./manifest.mjs"],
    desc: "校验 `yoao-extension-manifest/v1` 五类扩展点清单（`inference`、`trainer`、`format_adapter`、`theme`、`workbench`）",
  },
  {
    category: "声明式主题",
    from: ["./theme.mjs"],
    desc: "校验 `light`/`dark` 下 `--sc-*` 语义 CSS Token，阻止注入构造",
  },
  {
    category: "鉴权辅助（Node）",
    from: ["./auth.mjs"],
    desc: "只读凭据及 `*_FILE` 读取，基于 `crypto.timingSafeEqual` 的恒定时间鉴权",
  },
  {
    category: "清单签名与验签（Node）",
    from: ["./signing.mjs"],
    desc: "Ed25519 清单签名负载构造、签名（`signPluginManifest`）与验签（`verifyPluginSignature`）",
  },
  {
    category: "工作台沙箱桥接",
    from: ["./sandbox-bridge.mjs"],
    desc: "Web Worker 面板运行时（`createSandboxPanel`）、桥接版本兼容与沙箱 UI 树校验（亦经 `/sandbox` 导出）",
  },
  {
    category: "声明式视图、提案与图片分析",
    from: ["./ui-validation.mjs", "./ui-view.mjs", "./proposals.mjs", "./image-analysis.mjs"],
    desc: "`yoao-ui-view/v1`、`yoao-ui-proposal/v1` 与 `yoao-image-analysis/v1` 构造与校验辅助",
  },
  {
    category: "训练器协议校验",
    from: ["./trainer.mjs"],
    desc: "对应 `yoao-trainer/v1` 的静态/运行时契约校验",
  },
];

export function parseTomlArray(text, openBracketIdx) {
  if (text[openBracketIdx] !== "[") {
    throw new Error(`Expected '[' at index ${openBracketIdx}`);
  }
  const items = [];
  let depth = 0;
  let i = openBracketIdx + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "#") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (ch === '"') {
      i++;
      let value = "";
      let closed = false;
      while (i < text.length) {
        if (text[i] === "\\" && i + 1 < text.length) {
          value += text[i + 1];
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          closed = true;
          i++;
          break;
        }
        value += text[i];
        i++;
      }
      if (!closed) {
        throw new Error("Unterminated double-quoted string in TOML array");
      }
      if (depth === 0) items.push(value);
      continue;
    }
    if (ch === "'") {
      i++;
      const start = i;
      while (i < text.length && text[i] !== "'") i++;
      if (i >= text.length) {
        throw new Error("Unterminated single-quoted string in TOML array");
      }
      if (depth === 0) items.push(text.slice(start, i));
      i++;
      continue;
    }
    if (ch === "[") {
      depth++;
      i++;
      continue;
    }
    if (ch === "]") {
      if (depth === 0) {
        return { items, endIdx: i };
      }
      depth--;
      i++;
      continue;
    }
    i++;
  }
  throw new Error("Unterminated TOML array");
}

function findTableStart(toml, header) {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^[ \\t]*\\[${escaped}\\][ \\t]*(?:#[^\\n]*)?(?:\\r?\\n|$)`, "m").exec(
    toml,
  );
  return match ? match.index + match[0].length : -1;
}

export function parseOptionalDependencies(pyproject) {
  const start = findTableStart(pyproject, "project.optional-dependencies");
  if (start === -1) return [];

  const extras = [];
  let pos = start;
  while (pos < pyproject.length) {
    const lineEndIdx = pyproject.indexOf("\n", pos);
    const nextLinePos = lineEndIdx === -1 ? pyproject.length : lineEndIdx + 1;
    const rawLine = pyproject.slice(pos, lineEndIdx === -1 ? pyproject.length : lineEndIdx);
    const trimmed = rawLine.trim();

    if (trimmed === "" || trimmed.startsWith("#")) {
      pos = nextLinePos;
      continue;
    }
    if (trimmed.startsWith("[")) {
      break;
    }

    const keyMatch = rawLine.match(/^[ \t]*([A-Za-z0-9_-]+)[ \t]*=[ \t]*\[/);
    if (!keyMatch) {
      pos = nextLinePos;
      continue;
    }

    const openBracketIdx = pos + keyMatch[0].length - 1;
    const { items, endIdx } = parseTomlArray(pyproject, openBracketIdx);
    if (keyMatch[1] !== "dev") {
      extras.push({ name: keyMatch[1], deps: items });
    }
    const afterArrayLineEnd = pyproject.indexOf("\n", endIdx);
    pos = afterArrayLineEnd === -1 ? pyproject.length : afterArrayLineEnd + 1;
  }

  return extras;
}

export function parsePythonPyproject(pyproject, version = "unknown") {
  const pkgName = pyproject.match(/^name\s*=\s*"([^"]+)"/m)?.[1] ?? "yoao-plugin-sdk";
  const requiresPython = pyproject.match(/^requires-python\s*=\s*"([^"]+)"/m)?.[1] ?? ">=3.10";

  let baseDeps = [];
  const baseDepsMatch = pyproject.match(/^dependencies\s*=\s*\[/m);
  if (baseDepsMatch) {
    const openBracketIdx = baseDepsMatch.index + baseDepsMatch[0].length - 1;
    baseDeps = parseTomlArray(pyproject, openBracketIdx).items;
  }

  const entrypointMatch = pyproject.match(/\[project\.scripts\]\s*([\s\S]*?)(?:\n\[|\n*$)/);
  const cliEntry = entrypointMatch?.[1].trim().replace(/\n+/g, "; ") ?? "";
  const extras = parseOptionalDependencies(pyproject);

  return { pkgName, version, requiresPython, baseDeps, cliEntry, extras };
}

export function parsePythonSdk(yoaoRoot) {
  const versionPy = readFileSync(
    resolve(yoaoRoot, "packages/plugin-sdk-python/src/yoao_plugin_sdk/_version.py"),
    "utf8",
  );
  const version = versionPy.match(/__version__\s*=\s*"([^"]+)"/)?.[1] ?? "unknown";
  const pyproject = readFileSync(
    resolve(yoaoRoot, "packages/plugin-sdk-python/pyproject.toml"),
    "utf8",
  );
  return parsePythonPyproject(pyproject, version);
}

export function renderPythonSection(sdkInfo) {
  const { pkgName, version, requiresPython, baseDeps, cliEntry, extras } = sdkInfo;
  const baseDepList = baseDeps.map((d) => `\`${d}\``).join("、") || "无";
  const lines = [
    "## 包信息与可选依赖（extras）",
    "",
    `- **包名**：\`${pkgName}\`（当前版本 \`${version}\`，Python \`${requiresPython}\`，License：MIT）`,
    `- **基础依赖**：仅 ${baseDepList}，不锁定 PyTorch、TorchVision 或 OpenCV 版本`,
    `- **CLI 入口**：\`${cliEntry}\`（基础命令：\`version\`、\`validate\`、\`init\`、\`format check\`、\`trainer check\`；推理 extra 增加 \`dev\`、\`check\`、\`build\`）`,
    "",
    "| Extra | 运行时依赖 | 适用场景与主要命名空间 |",
    "| --- | --- | --- |",
    `| 基础包（无 extra） | ${baseDepList} | \`yoao_plugin_sdk.{manifest,auth,cli,inference,trainer,format_adapter,ui_view,proposals,image_analysis}\` |`,
  ];

  for (const ex of extras) {
    const depCol = ex.deps.length ? ex.deps.map((d) => `\`${d}\``).join(", ") : "无额外运行时依赖";
    const desc = EXTRA_NOTES[ex.name] ?? ex.name;
    lines.push(`| \`[${ex.name}]\` | ${depCol} | ${desc} |`);
  }
  return { content: lines.join("\n"), version, extraCount: extras.length };
}

export function parseJsSdk(yoaoRoot) {
  const pkg = JSON.parse(
    readFileSync(resolve(yoaoRoot, "packages/plugin-sdk-js/package.json"), "utf8"),
  );
  const indexMjs = readFileSync(
    resolve(yoaoRoot, "packages/plugin-sdk-js/src/index.mjs"),
    "utf8",
  );
  const exportsBySource = new Map();
  const exportRe = /export\s*\{([\s\S]*?)\}\s*from\s*"([^"]+)";/g;
  let m;
  while ((m = exportRe.exec(indexMjs)) !== null) {
    const symbols = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    exportsBySource.set(m[2], symbols);
  }
  return { pkg, exportsBySource };
}

export function renderJsSection(yoaoRoot) {
  const { pkg, exportsBySource } = parseJsSdk(yoaoRoot);
  const binCmd = Object.keys(pkg.bin ?? {})[0] ?? "yoao-plugin-js";
  const binPath = pkg.bin?.[binCmd] ?? "./src/cli.mjs";
  const exportKeys = Object.keys(pkg.exports ?? {});
  const entryPoints = exportKeys.length
    ? exportKeys.map((key) => (key === "." ? pkg.name : `${pkg.name}/${key.replace(/^\.\//, "")}`))
    : [pkg.name];
  const lines = [
    "## 包信息与导出符号",
    "",
    `- **包名**：\`${pkg.name}\`（当前版本 \`${pkg.version}\`，Node.js \`${pkg.engines?.node ?? ">=20.0.0"}\`，License：${pkg.license ?? "MIT"}）`,
    "- **包类型**：零运行时依赖纯 ESM + `.d.ts`",
    `- **导出入口**：${entryPoints.map((entry) => `\`${entry}\``).join("、")}`,
    `- **CLI 命令**：\`${binCmd}\`（\`${binPath}\`，子命令：\`validate\`、\`validate-theme\`）`,
    "",
    "| 分类 | 导出符号 | 说明 |",
    "| --- | --- | --- |",
  ];

  let symbolCount = 0;
  for (const group of JS_EXPORT_GROUPS) {
    const sources = Array.isArray(group.from) ? group.from : [group.from];
    const syms = sources.flatMap((src) => exportsBySource.get(src) ?? []);
    if (syms.length === 0) continue;
    symbolCount += syms.length;
    lines.push(
      `| ${group.category} | ${syms.map((s) => `\`${s}\``).join(", ")} | ${group.desc} |`,
    );
  }
  return { content: lines.join("\n"), version: pkg.version, symbolCount };
}

function spliceMarker(fileText, startMarker, endMarker, body, fileLabel) {
  const startIdx = fileText.indexOf(startMarker);
  const endIdx = fileText.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    console.error(`[generate-plugin-sdk-reference] ${fileLabel} 缺少有效标记 ${startMarker} / ${endMarker}`);
    process.exit(1);
  }
  return `${fileText.slice(0, startIdx + startMarker.length)}\n\n${body}\n\n${fileText.slice(endIdx)}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const yoaoRoot = resolveYoaoRepoRoot("generate-plugin-sdk-reference");
  const py = renderPythonSection(parsePythonSdk(yoaoRoot));
  const pyUpdated = spliceMarker(
    readFileSync(PY_TARGET, "utf8"),
    "<!-- plugin-sdk-python:start -->",
    "<!-- plugin-sdk-python:end -->",
    py.content,
    "plugins/sdk/python.md",
  );
  emitGenerated({
    dst: PY_TARGET,
    content: pyUpdated,
    label: "generate-plugin-sdk-python",
    detail: `v${py.version}, ${py.extraCount} extras`,
  });

  const js = renderJsSection(yoaoRoot);
  const jsUpdated = spliceMarker(
    readFileSync(JS_TARGET, "utf8"),
    "<!-- plugin-sdk-js:start -->",
    "<!-- plugin-sdk-js:end -->",
    js.content,
    "plugins/sdk/javascript.md",
  );
  emitGenerated({
    dst: JS_TARGET,
    content: jsUpdated,
    label: "generate-plugin-sdk-js",
    detail: `v${js.version}, ${js.symbolCount} exports`,
  });
}
