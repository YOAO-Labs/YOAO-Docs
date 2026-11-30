import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createMarkdownRenderer } from "vitepress";

const DOCS_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PLUGIN_PATH = path.join(DOCS_ROOT, ".vitepress/markdown/cjk-emphasis.ts");
const { cjkEmphasisPlugin } = await import(`file://${PLUGIN_PATH}`);

const md = await createMarkdownRenderer(DOCS_ROOT, {
  config(instance) {
    cjkEmphasisPlugin(instance);
  },
});

test("renders bold around CJK quotes and brackets adjacent to CJK characters", () => {
  const cases = [
    [
      "切换到数据集详情的**「项目关联」**页签",
      "<p>切换到数据集详情的<strong>「项目关联」</strong>页签</p>",
    ],
    [
      "通过**「数据」「来源与同步」「质量」**三个页签",
      "<p>通过<strong>「数据」「来源与同步」「质量」</strong>三个页签</p>",
    ],
    [
      "承担**数据管理员（Data Manager）**职责",
      "<p>承担<strong>数据管理员（Data Manager）</strong>职责</p>",
    ],
    [
      "执行**条件创建（Conditional PUT）**并确认",
      "<p>执行<strong>条件创建（Conditional PUT）</strong>并确认</p>",
    ],
    [
      "打开**「质量」→「新建检测」**：",
      "<p>打开<strong>「质量」→「新建检测」</strong>：</p>",
    ],
    [
      "按**`Ctrl+S`**保存",
      "<p>按<strong><code>Ctrl+S</code></strong>保存</p>",
    ],
    [
      "点击**「A」**与**「B」**按钮",
      "<p>点击<strong>「A」</strong>与<strong>「B」</strong>按钮</p>",
    ],
  ];

  for (const [input, expected] of cases) {
    assert.equal(md.render(input).trim(), expected);
  }
});

test("preserves non-emphasis ASCII math, snake_case, and spaced asterisks", () => {
  assert.equal(md.render("计算 a*(b+c)*d 的值").trim(), "<p>计算 a*(b+c)*d 的值</p>");
  assert.equal(md.render("字段 foo_bar_baz 不变").trim(), "<p>字段 foo_bar_baz 不变</p>");
  assert.equal(md.render("公式 2 * 3 * 4 结果").trim(), "<p>公式 2 * 3 * 4 结果</p>");
});
