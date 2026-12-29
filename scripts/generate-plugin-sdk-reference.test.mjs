import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseOptionalDependencies,
  parsePythonPyproject,
  renderPythonSection,
} from "./generate-plugin-sdk-reference.mjs";

const SAMPLE_PYPROJECT = `[project]
name = "yoao-plugin-sdk"
requires-python = ">=3.10"
dependencies = [
    "pydantic>=2.5",
]

[project.optional-dependencies]
inference-runtime = [
    # contains ] in comment to ensure comment handling works
    "yoao-sdk[protocol]>=0.21.0,<0.22",
    "httpx>=0.27",
    "fastapi>=0.110",
    "cryptography>=43.0.0",
    "pillow>=10.0",
]
inference = [
    "yoao-sdk[protocol]>=0.21.0,<0.22",
    "httpx>=0.27",
    "fastapi>=0.115",
    "cryptography>=43.0.0",
    "pillow>=10.0",
    "uvicorn>=0.30",
]
mask = [
    'numpy>=1.24',
    "opencv-python-headless>=4.8",
    "shapely>=2.0",
]
format = []
trainer = []
dev = [
    "pytest>=8.0",
]

[project.scripts]
yoao-plugin = "yoao_plugin_sdk.cli:main"
`;

test("parseOptionalDependencies 保留依赖字符串内部的方括号 extras，不被 ] 提前截断", () => {
  const extras = parseOptionalDependencies(SAMPLE_PYPROJECT);
  const byName = Object.fromEntries(extras.map((e) => [e.name, e.deps]));

  assert.deepEqual(byName["inference-runtime"], [
    "yoao-sdk[protocol]>=0.21.0,<0.22",
    "httpx>=0.27",
    "fastapi>=0.110",
    "cryptography>=43.0.0",
    "pillow>=10.0",
  ]);
  assert.deepEqual(byName.inference, [
    "yoao-sdk[protocol]>=0.21.0,<0.22",
    "httpx>=0.27",
    "fastapi>=0.115",
    "cryptography>=43.0.0",
    "pillow>=10.0",
    "uvicorn>=0.30",
  ]);
  assert.deepEqual(byName.mask, ["numpy>=1.24", "opencv-python-headless>=4.8", "shapely>=2.0"]);
  assert.deepEqual(byName.format, []);
  assert.deepEqual(byName.trainer, []);
  assert.equal("dev" in byName, false);
});

test("renderPythonSection 正确渲染包含 extras 的依赖行并保留空 extra 的无额外依赖说明", () => {
  const info = parsePythonPyproject(SAMPLE_PYPROJECT, "0.2.0");
  const { content } = renderPythonSection(info);

  assert.match(
    content,
    /\| `\[inference-runtime\]` \| `yoao-sdk\[protocol\]>=0\.21\.0,<0\.22`, `httpx>=0\.27`, `fastapi>=0\.110`, `cryptography>=43\.0\.0`, `pillow>=10\.0` \|/,
  );
  assert.match(
    content,
    /\| `\[inference\]` \| `yoao-sdk\[protocol\]>=0\.21\.0,<0\.22`, `httpx>=0\.27`, `fastapi>=0\.115`, `cryptography>=43\.0\.0`, `pillow>=10\.0`, `uvicorn>=0\.30` \|/,
  );
  assert.match(content, /\| `\[format\]` \| 无额外运行时依赖 \|/);
  assert.match(content, /\| `\[trainer\]` \| 无额外运行时依赖 \|/);
});

test("parseOptionalDependencies 支持文件末尾无后续表头及单行数组", () => {
  const eofToml = `[project.optional-dependencies]
single = ["pkg[a,b]>=1.0", 'other[c]>=2.0']
empty = []`;
  const extras = parseOptionalDependencies(eofToml);
  assert.deepEqual(extras, [
    { name: "single", deps: ["pkg[a,b]>=1.0", "other[c]>=2.0"] },
    { name: "empty", deps: [] },
  ]);
});
