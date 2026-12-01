import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createMarkdownRenderer } from "vitepress";

const DOCS_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PLUGIN_PATH = path.join(DOCS_ROOT, ".vitepress/markdown/table-wrapper.ts");
const { tableWrapperPlugin } = await import(`file://${PLUGIN_PATH}`);

const md = await createMarkdownRenderer(DOCS_ROOT, {
  config(instance) {
    tableWrapperPlugin(instance);
    tableWrapperPlugin(instance);
  },
});

test("wraps markdown tables in a focusable scroll container once", () => {
  const html = md.render(["| 列一 | 列二 |", "| --- | --- |", "| 值 A | 值 B |"].join("\n"));

  assert.match(html, /^<div class="doc-table-wrap" tabindex="0">\n<table>\n/);
  assert.match(html, /<\/table>\n<\/div>\n$/);
  assert.equal((html.match(/doc-table-wrap/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<table[^>]*tabindex=/);
});

test("wraps tables nested inside details and blockquotes", () => {
  const inDetails = md.render(
    ["<details>", "<summary>展开</summary>", "", "| A | B |", "| --- | --- |", "| 1 | 2 |", "", "</details>"].join("\n"),
  );
  assert.match(inDetails, /<details>[\s\S]*<div class="doc-table-wrap" tabindex="0">\n<table>[\s\S]*<\/table>\n<\/div>[\s\S]*<\/details>/);

  const inQuote = md.render(["> | A | B |", "> | --- | --- |", "> | 1 | 2 |"].join("\n"));
  assert.match(inQuote, /<blockquote>[\s\S]*<div class="doc-table-wrap" tabindex="0">\n<table>[\s\S]*<\/table>\n<\/div>[\s\S]*<\/blockquote>/);
});
