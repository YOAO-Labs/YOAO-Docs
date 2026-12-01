import type { MarkdownRenderer } from "vitepress";

const wrappedRules = new WeakSet<object>();

export function tableWrapperPlugin(md: MarkdownRenderer): void {
  if (wrappedRules.has(md.renderer.rules)) return;
  wrappedRules.add(md.renderer.rules);

  const prevClose = md.renderer.rules.table_close;

  md.renderer.rules.table_open = (tokens, idx, options, _env, self) =>
    `<div class="doc-table-wrap" tabindex="0">\n${self.renderToken(tokens, idx, options)}`;

  md.renderer.rules.table_close = (tokens, idx, options, env, self) => {
    const closeHtml = prevClose
      ? prevClose(tokens, idx, options, env, self)
      : self.renderToken(tokens, idx, options);
    return `${closeHtml}</div>\n`;
  };
}
