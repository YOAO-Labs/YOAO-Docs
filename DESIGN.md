# YOAO Docs Design System (`DESIGN.md`)

> 亮色纸面终端（Paper Terminal），暗色午夜精密仪器（Midnight Precision Instrument）：单色克制、1px 细线层级、真实产品界面优先。CSS 变量唯一真源为 [`.vitepress/theme/styles/tokens.css`](.vitepress/theme/styles/tokens.css)。

## 1. 核心原则

1. **单色克制**：禁用高饱和装饰色（无 Acid Lime `#e4f222`、无蓝紫/彩虹渐变），靠灰阶明度、字重、1px 细线与黑白反转主按钮建层次。
2. **双主题**：Light（`#fafafa` / `#171717`）与 Dark（`#08090a` / `#ffffff`），默认跟随 `prefers-color-scheme`，由 `html.dark` 切换。
3. **细线建层**：亮色用双环 `0 0 0 1px rgba(0, 0, 0, 0.08), 0 0 0 2px #fafafa`，暗色用内嵌环 `0 0 0 1px #23252a inset`；拒绝大外投影。
4. **单一绿色信号**：终端绿 `#297a3a`（亮）/ `#27a644`（暗）仅用于 `✓` 与在线状态；`violet`/`amber`/`ruby`/`sky` 仅限提示块与语义状态。
5. **产品即内容**：首页用可交互工作台模拟岛与终端演示，无板块间横向分割线；阅读页统一栏宽，零跨页跳宽。

## 2. 色彩令牌

除 `tokens.css` 与 `tailwind.css` 外，`.vitepress/theme/` 禁止硬编码 `#hex`/`rgb()`/`rgba()`（`pnpm check:tokens` 强制拦截）。

| 角色 | Light | Dark | 核心变量 |
| --- | --- | --- | --- |
| Level 0 画布/侧栏 | `#fafafa` | `#08090a` | `--yoao-bg` / `--yoao-home-canvas` |
| Level 1 卡片/代码块 | `#ffffff` | `#0f1011` | `--yoao-surface` / `--yoao-home-surface` |
| Level 2 表头/抬升 | `#f3f3f4` | `#161718` | `--yoao-surface-alt` / `--yoao-home-elevated` |
| Level 3 悬停底 | `#ebebeb` | `#23252a` | `--yoao-surface-hover` |
| Border / Strong | `#ebebeb` / `#d4d4d4` | `#23252a` / `#383b3f` | `--yoao-border` / `--yoao-border-strong` |
| Nav Glass | `rgba(250, 250, 250, 0.86)` | `rgba(8, 9, 10, 0.84)` | `--yoao-nav-bg` |
| Primary Ink（标题/`<strong>`/内链） | `#171717` | `#ffffff` | `--yoao-fg` / `--yoao-home-ink-1` |
| Reading Body | `#4d4d4d` | `#b4bcc8` | `--yoao-fg-body` |
| Secondary / Subtle / Quaternary | `#4d4d4d` / `#666666` / `#8f8f8f` | `#d0d6e0` / `#8a8f98` / `#62666d` | `--yoao-fg-muted` / `--yoao-fg-subtle` / `--yoao-home-ink-4` |
| Primary CTA（底/字/悬停） | `#171717` / `#ffffff` / `#2c2c2c` | `#ffffff` / `#08090a` / `#e5e5e6` | `--yoao-primary*` |
| Accent Soft（激活侧栏/目录） | `rgba(23, 23, 23, 0.055)` | `rgba(255, 255, 255, 0.06)` | `--yoao-accent-soft` |
| Inline Code（字/底/边） | `#171717` / `#ebebed` / `#d8d8dc` | `#f7f8f8` / `#1e2025` / `#353841` | `--yoao-code-inline-*` |
| 终端信号绿 | `#297a3a` | `#27a644` | `--yoao-positive` / `--yoao-home-signal` |

## 3. 中英文字体与排版

本地自托管 Fontsource 可变字体（`@fontsource-variable/geist`、`geist-mono`、`noto-sans-sc`，入口 `.vitepress/theme/index.ts`，禁 Google Fonts）。启用 `"liga" on, "calt" on` 与 `text-rendering: optimizeLegibility`；CJK 标点紧邻加粗由 [`.vitepress/markdown/cjk-emphasis.ts`](.vitepress/markdown/cjk-emphasis.ts) 处理。

- 字体变量：`--docs-font-display`（`Geist`）、`--docs-font-sans`（`Geist + Noto Sans SC`）、`--docs-font-mono`（`Geist Mono`，`"zero" on`）。

| 角色 | 字号 / 字重 / 行高 / 字距 | 备注 |
| --- | --- | --- |
| 首页 Display / Section | `42/56/64px` / `500` / `1.12` / `-0.03em`；`32/42/44px` / `500` / `1.2` / `-0.022em` | 禁 `700+` 粗体 |
| 文档 H1 / H2 / H3 | `28/34px` / `600` / `1.2`；`21px` / `600` / `1.35`（顶细线）；`17.5px` / `600` / `1.42` | `--yoao-fg` |
| 正文 / `<strong>` | `15.5px` / `400` / `1.8`（`--yoao-fg-body`，`text-autospace: normal`）；`<strong>` 升 `600` + `--yoao-fg` | 暗色正文不得与 `#ffffff` 同亮 |
| 行间代码 / 代码块 / Eyebrow | `0.875em`（1px 边 / 5px 圆角）；`13.5px` / `1.65`；`11px` / `0.075em` / `tabular-nums` | `Geist Mono` |

## 4. 间距、圆角与版式架构

- **栅格与圆角**：`4px` 基准；圆角仅 3 档：`6px`（按钮/卡片/输入/代码块/浮层）、`12px`（`16:9` 首页大舞台）、`9999px`（胶囊）；禁 `16px+` 卡片圆角。
- **产品首页（`DocsHome`）**：最大宽 `1440px`，无顶栏下边框/进度条/板块分割线；五段结构由 [`scripts/check-home-quality.mjs`](scripts/check-home-quality.mjs) 守护：`#intro`（Hero + 16:9 模糊→清晰工作台）→ `#capabilities`（单章淡入淡出工作流）→ `#terminal`（`yoao CLI` / `Python SDK`）→ `#architecture`（协议账本）→ `#docs`（无边框入口索引）。`.docs-home-page` 必须 `overflow-x: clip`（禁 `overflow-x: hidden`，以免破坏 `position: sticky`）；动效尊重 `prefers-reduced-motion: reduce`。
- **文档内页（`docs-reading-page`）**：左侧栏 `>= 960px` 锁定 `216px`、隐藏原生滚动条且不设 `scrollbar-gutter`；所有内页统一 `--docs-content-width: 900px`；隐藏默认右侧 `.VPDoc .aside`，由 `DocOutlineDrawer.vue` 提供右上角默认收起的 `248px` 大纲浮层（`aside: false` 不显示）。
- **常见编码铁律**：纵向文本堆栈用 `flex flex-col gap-*`（避开 VitePress `base.css` 覆盖 Tailwind `space-y-*`）；所有可交互控件保留 2px `:focus-visible` 主墨焦点环并支持 `Escape` 关闭。

## 5. 关键源码与必跑门禁

| 文件 | 职责 |
| --- | --- |
| [`.vitepress/theme/styles/tokens.css`](.vitepress/theme/styles/tokens.css) | 双主题单色令牌与 `--vp-*` 映射真源 |
| [`.vitepress/theme/styles/tailwind.css`](.vitepress/theme/styles/tailwind.css) | Tailwind v4 语义工具类（禁 Preflight） |
| [`.vitepress/theme/docs-theme.css`](.vitepress/theme/docs-theme.css) / [`docs-home.css`](.vitepress/theme/docs-home.css) | 阅读页（216px 侧栏 / 900px 栏宽）与首页（1440px）样式 |
| [`.vitepress/theme/components/DocOutlineDrawer.vue`](.vitepress/theme/components/DocOutlineDrawer.vue) | 非常驻大纲抽屉 |
| [`.vitepress/markdown/cjk-emphasis.ts`](.vitepress/markdown/cjk-emphasis.ts) | CJK 标点加粗扩展 |
| [`.vitepress/theme/components/home/HomeHero.vue`](.vitepress/theme/components/home/HomeHero.vue) | 首页五板块与 React + Motion 模拟岛 |

```bash
pnpm check:tokens
node --test scripts/home-motion.test.mjs scripts/cjk-emphasis.test.mjs
pnpm build
node scripts/check-home-quality.mjs http://127.0.0.1:4188/ --check-scroll --json
node scripts/check-reading-layout.mjs capture http://127.0.0.1:4188/ /tmp/reading-baseline.json
node scripts/check-reading-layout.mjs verify http://127.0.0.1:4188/ /tmp/reading-baseline.json
```
