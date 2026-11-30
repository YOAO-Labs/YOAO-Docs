# YOAO Docs Design System (`DESIGN.md`)

> 亮色为纸面终端（Paper Terminal），暗色为午夜精密仪器（Midnight Precision Instrument）。全站遵循极致单色克制、细线几何层级与真实产品界面优先。

本文档是 `YOAO-Docs` 仓库的统一视觉与交互准则，融合并裁剪自 Linear（暗色精密界面）与 Vercel（亮色单色排版）两套设计参考，并结合 YOAO 双语技术文档站的工程约束收口为单一事实源。所有实现级 CSS 变量以 [`.vitepress/theme/styles/tokens.css`](.vitepress/theme/styles/tokens.css) 为准。

---

## 1. 核心原则

1. **极致单色克制**：移除一切装饰性高饱和强调色（不采用 Acid Lime `#e4f222`，不采用营销彩虹渐变）。界面仅通过灰阶明度、字重、细线与反转黑/白主按钮建立视觉重心。
2. **双主题与系统自适应**：亮色（Light）遵循纸面暖白 `#fafafa` + 近黑 `#171717`；暗色（Dark）遵循深空近黑 `#08090a` + 纸白 `#ffffff`。默认跟随系统 `prefers-color-scheme`，并支持通过 `html.dark` 切换。
3. **细线建层，拒绝投影堆叠**：优先使用 `1px` 细线（Hairline）与内嵌 `box-shadow` 环（Inset Ring）界定卡片与面板，避免大面积外投影或厚重分割线。
4. **产品即视觉内容**：不使用股票摄影、装饰插画或无意义抽象背景。首页演示采用可交互的工作台模拟组件与终端命令面板，并保持组件边界清晰以便后续直接替换为产品前端真实组件。
5. **单一绿色信号**：仅保留终端绿 `#297a3a`（亮）/ 脉冲绿 `#27a644`（暗）用于终端确认符号 `✓` 与在线/运行状态点。其余语义色（`violet` / `amber` / `ruby` / `sky`）仅限文档提示块与组件语义状态，禁止用于常规导航或营销装饰。
6. **无边界流动版式**：首页各板块之间不放横向分割线，依靠留白节奏与滚动动效过渡；阅读页全部采用统一正文栏宽，消除跨页跳宽。

---

## 2. 色彩系统（Dual-Theme Monochrome Tokens）

除 [`.vitepress/theme/styles/tokens.css`](.vitepress/theme/styles/tokens.css) 与 [`.vitepress/theme/styles/tailwind.css`](.vitepress/theme/styles/tailwind.css) 外，`.vitepress/theme/` 内所有 `.css` 与 `.vue` 文件严禁出现硬编码 `#hex`、`rgb()` 或 `rgba()`（由 `pnpm check:tokens` 强制拦截）。

### 2.1 表面与边框层级

| 层级 | 语义角色 | Light (Vercel Paper) | Dark (Linear Void) | 核心变量 |
| --- | --- | --- | --- | --- |
| Level 0 | 页面画布 / 侧边栏底色 | `#fafafa` | `#08090a` | `--yoao-bg` / `--yoao-home-canvas` |
| Level 1 | 卡片 / 代码块 / 浮层表面 | `#ffffff` | `#0f1011` | `--yoao-surface` / `--yoao-home-surface` |
| Level 2 | 次级表面 / 表头 / 抬升面板 | `#f3f3f4` | `#161718` | `--yoao-surface-alt` / `--yoao-home-elevated` |
| Level 3 | 悬停态 / 轻微交互底色 | `#ebebeb` | `#23252a` | `--yoao-surface-hover` |
| Border | 细线边框 / 分隔线 | `#ebebeb` | `#23252a` | `--yoao-border` / `--yoao-divider` |
| Border Strong | 强边框 / 悬停边框 / 链接下划线 | `#d4d4d4` | `#383b3f` | `--yoao-border-strong` |
| Nav Glass | 粘性顶栏磨砂底色 | `rgba(250, 250, 250, 0.86)` | `rgba(8, 9, 10, 0.84)` | `--yoao-nav-bg` |

### 2.2 文字明度阶梯

文档正文必须低于纯主墨亮度，确保标题与 `<strong>` 加粗无需借助彩色即可一眼区分。

| 文本层级 | 用途 | Light | Dark | 核心变量 |
| --- | --- | --- | --- | --- |
| Primary Ink | 标题、`<strong>`、表头、正文内链、主按钮字 | `#171717` | `#ffffff` | `--yoao-fg` / `--yoao-home-ink-1` |
| Reading Body | 文档正文段落、列表、表格单元格、提示块正文 | `#4d4d4d` | `#b4bcc8` | `--yoao-fg-body` |
| Secondary | 导语段落、导航项、次级按钮文字 | `#4d4d4d` | `#d0d6e0` | `--yoao-fg-muted` / `--yoao-home-ink-2` |
| Subtle / Meta | 辅助说明、时间戳、页眉标签、非激活图标 | `#666666` | `#8a8f98` | `--yoao-fg-subtle` / `--yoao-home-ink-3` |
| Quaternary | 极弱占位与画布标注辅助线 | `#8f8f8f` | `#62666d` | `--yoao-home-ink-4` |

### 2.3 主操作、行间代码与信号色

| 语义 | Light | Dark | 核心变量 |
| --- | --- | --- | --- |
| 主按钮底 / 字 | `#171717` / `#ffffff` | `#ffffff` / `#08090a` | `--yoao-primary` / `--yoao-primary-fg` |
| 悬停主按钮底 | `#2c2c2c` | `#e5e5e6` | `--yoao-primary-hover` |
| 弱强调底（激活侧栏/目录） | `rgba(23, 23, 23, 0.055)` | `rgba(255, 255, 255, 0.06)` | `--yoao-accent-soft` |
| 行间代码（字 / 底 / 边） | `#171717` / `#ebebed` / `#d8d8dc` | `#f7f8f8` / `#1e2025` / `#353841` | `--yoao-code-inline-*` |
| 终端信号绿 | `#297a3a` | `#27a644` | `--yoao-positive` / `--yoao-home-signal` |

---

## 3. 中英文字体系统（Bilingual Typography）

全部字体通过 Fontsource 可变字体包本地自托管（`@fontsource-variable/geist`、`@fontsource-variable/geist-mono`、`@fontsource-variable/noto-sans-sc`），在 [`.vitepress/theme/index.ts`](.vitepress/theme/index.ts) 引入。禁止依赖外网 Google Fonts；`Noto Sans SC Variable` 通过 101 个 `unicode-range` 切片按页面实际出现的汉字按需加载。

### 3.1 用途映射

| 用途 | 字体策略 | CSS 变量 |
| --- | --- | --- |
| 产品宣传标题 | `Geist`（中文字符无缝衔接 `Noto Sans SC`） | `--docs-font-display` |
| 文档标题 | `Geist + Noto Sans SC` | `--docs-font-sans` |
| 文档正文 | `Geist + Noto Sans SC` | `--docs-font-sans`（映射 `--vp-font-family-base`） |
| UI 界面 | `Geist + Noto Sans SC` | `--docs-font-sans`（映射 `--font-sans`） |
| 代码块与行间代码 | `Geist Mono`（代码内中文注释回退 `Noto Sans SC`） | `--docs-font-mono`（映射 `--vp-font-family-mono`） |

### 3.2 字号、字重与排印细节

| 角色 | 字号 | 字重 | 行高 | 字距 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 首页 Display 标题 | `42px` / `56px` / `64px` | `500` | `1.12` | `-0.03em` | `.yoao-home-display`，克制中粗，避免 700+ 笨重感 |
| 首页 Section 标题 | `32px` / `42px` / `44px` | `500` | `1.2` | `-0.022em` | `.yoao-home-heading` |
| 文档 H1 | `28px`（移动）/ `34px`（桌面） | `600` | `1.2` | `-0.024em` | 纯主墨 `--yoao-fg` |
| 文档 H2 | `21px` | `600` | `1.35` | `-0.02em` | 顶部带 `1px` 细分隔线 `--yoao-divider` |
| 文档 H3 | `17.5px` | `600` | `1.42` | `-0.015em` | 纯主墨 `--yoao-fg` |
| 文档正文 / 列表 | `15.5px` | `400` | `1.8` | 默认 | `--yoao-fg-body`，启用 `text-autospace: normal` |
| 文档强调 `<strong>` | 继承 | `600` | 继承 | 继承 | 强制提升至 `--yoao-fg` |
| 行间代码 `:not(pre) > code` | `0.875em` | `400` | 继承 | 默认 | `1px` 细边框、`5px` 圆角、`"zero" on` |
| 代码块 `pre code` | `13.5px` | `400` | `1.65` | 默认 | `Geist Mono Variable`、`"zero" on` |
| Eyebrow / 眉标 | `11px` | `400` | `1.4` | `0.075em` | 大写等宽标签，`tabular-nums` |

- 全站启用 `"liga" on, "calt" on`、`text-rendering: optimizeLegibility` 与抗锯齿渲染；不再使用 Inter 专属的 `"cv01"`。
- Markdown 解析层在 [`.vitepress/markdown/cjk-emphasis.ts`](.vitepress/markdown/cjk-emphasis.ts) 扩展了 CJK 标点边界规则，确保 `的**「项目关联」**页签`、`承担**数据管理员（Data Manager）**职责` 等中文紧邻标点的加粗正确渲染为 `<strong>`。

---

## 4. 间距、圆角与海拔规则

- **基础栅格**：`4px` 为基准单位，常用节奏 `4 / 8 / 12 / 16 / 24 / 32 / 48 / 96px`。
- **圆角词汇表**（仅限 3 档，禁止卡片使用 `16px+` 超大圆角）：
  - `6px`（`--yoao-radius` / `--yoao-radius-sm`）：按钮、常规卡片、输入框、代码块、提示块、大纲浮层。
  - `12px`（`--yoao-radius-lg`）：首页 `16:9` 工作台舞台等大型产品展示框架。
  - `9999px`：胶囊徽标、文档类型标签。
- **海拔与边框**：
  - 亮色卡片使用双环 `0 0 0 1px rgba(0, 0, 0, 0.08), 0 0 0 2px #fafafa`。
  - 暗色卡片使用内嵌细线 `0 0 0 1px #23252a inset`。
  - 禁止用柔和外投影替代细线层次。

---

## 5. 版式架构

### 5.1 产品首页（`DocsHome`）

- **容器宽度**：最大宽 `1440px`（`max-w-[1440px]`），窄边留白，无顶栏下边框、无顶部阅读进度条、无板块间横向分割线。
- **五段式结构**（由 [`scripts/check-home-quality.mjs`](scripts/check-home-quality.mjs) 守护）：
  1. `#intro`（Hero + 16:9 模糊到清晰工作台）：首屏全宽 16:9 模拟工作台铺底并保持轻模糊，左侧主标题与右侧简介 + 主/次按钮（`阅读文档`、`CLI 与 SDK`）叠置其上；向下滚动时介绍层平滑淡出（并切换 `inert`），工作台转为清晰且可直接交互。
  2. `#capabilities`（单章淡入淡出工作流）：工作台标注 -> AI 审阅 -> 在线学习三步按滚动进度逐章切换淡入淡出，同屏仅渲染当前激活章节，不堆叠多卡。
  3. `#terminal`（终端即演示）：可切换 `yoao CLI` 与 `Python SDK`，命令前缀 `▲`、成功回执 `✓` 使用信号绿。
  4. `#architecture`（协议账本）：极简结构化列表展示路由、协议与生态能力。
  5. `#docs`（文档入口索引）：无边框分组索引，直达各领域文档。
- **滚动与动效规则**：
  - `.docs-home-page` 必须使用 `overflow-x: clip`（严禁 `overflow-x: hidden`，否则破坏 `position: sticky`）。
  - 所有滚动驱动动效使用 `motion-v`（Vue 壳层）与 `motion/react`（React 模拟岛），并完整尊重 `prefers-reduced-motion: reduce`。

### 5.2 文档内页（`docs-reading-page`）

- **左侧边栏**：桌面端（`>= 960px`）宽度严格锁定 `216px`（阻止 VitePress 在 `>= 1440px` 宽屏自动拉宽）；隐藏原生右侧滚动条且不预留 `scrollbar-gutter` 空槽，仅保留滚轮与触控板滚动；激活项以左侧 `1.5px` 细竖线和 `--yoao-accent-soft` 标识。
- **统一正文栏宽**：所有文档页（含导览页 `docs-hub-page` 与普通阅读页、有/无侧栏）统一为 `--docs-content-width: 900px`，跨页切换零左右跳动。宽表格与代码块仅在自身容器内横向滚动。
- **非常驻右侧大纲**：隐藏 VitePress 默认常驻 `.VPDoc .aside`；桌面端由 [`.vitepress/theme/components/DocOutlineDrawer.vue`](.vitepress/theme/components/DocOutlineDrawer.vue) 在右上角提供默认收起的「本页大纲」按钮，点击后弹出 `248px` 单色目录浮层并高亮当前章节，支持点击条目、点击外部或按 `Escape` 收起；`aside: false` 的导览页不显示该触发按钮。

---

## 6. 组件模式

| 组件 | 亮色表现 | 暗色表现 | 关键约束 |
| --- | --- | --- | --- |
| Primary CTA | 底 `#171717`、字 `#ffffff`、`6px` 圆角、高 `38px` | 底 `#ffffff`、字 `#08090a`、`6px` 圆角、高 `38px` | 每视口保持单一最强视觉焦点 |
| Ghost CTA | 透明底、`1px` `#ebebeb` 环、字 `#4d4d4d` | 透明底、`1px` `#23252a` 环、字 `#d0d6e0` | 悬停提亮字色与边框环 |
| Bordered Card | 底 `#ffffff`、双环细线、`6px` 圆角 | 底 `#0f1011`、内嵌 `#23252a` 环、`6px` 圆角 | 导览页 3 列网格单卡宽不低于 `260px` |
| Inline Code | 字 `#171717`、底 `#ebebed`、`1px` `#d8d8dc` 边 | 字 `#f7f8f8`、底 `#1e2025`、`1px` `#353841` 边 | `Geist Mono`，与正文有清晰对比 |
| Inline Link | 字 `#171717`、`1px` `#d4d4d4` 下划线 | 字 `#ffffff`、`1px` `#383b3f` 下划线 | 悬停下划线加深至主墨色，不用蓝紫色 |
| Terminal Block | 纸白/浅灰终端、命令 `▲`、确认 `✓` (`#297a3a`) | `#0f1011` 终端、命令 `▲`、确认 `✓` (`#27a644`) | `Geist Mono` + `tabular-nums` |

---

## 7. Do's and Don'ts

### Do

- 所有颜色先定义在 [`.vitepress/theme/styles/tokens.css`](.vitepress/theme/styles/tokens.css)，组件与页面仅消费 `--yoao-*` 或 Tailwind 语义类。
- 纵向文本堆栈优先使用 `flex flex-col gap-*`，避开 VitePress 未分层 `base.css` 对 `h1/h2/h3/p` 的 `margin: 0` 覆盖 Tailwind `space-y-*` 的问题。
- 保持首页与文档内页共用同一套双主题单色基调与自托管 `Geist + Noto Sans SC + Geist Mono` 字体栈。
- 为每个可交互控件保留清晰的 `:focus-visible` 2px 主墨焦点环，并通过键盘（含 `Escape`）可操作。

### Don't

- 禁止在常规按钮、导航、链接或卡片上引入 Acid Lime `#e4f222`、Indigo 蓝紫或装饰性渐变。
- 禁止在 `.vitepress/theme/` 业务组件和样式表中写死 `#hex` / `rgb()` 色值。
- 禁止在首页板块间添加水平分割线，或把多步工作流挤成高密度静态多卡堆叠。
- 禁止使用 `700+` 粗体作为大标题，或给卡片/面板设置 `16px+` 圆角。
- 禁止在 `.docs-home-page` 上使用 `overflow-x: hidden`，或在 `.VPSidebar` 上恢复 `scrollbar-gutter: stable`。
- 禁止在文档正文中使用未加边框的低对比行间代码底色，或让暗色正文直接与纯白 `#ffffff` 同亮度。

---

## 8. 实现索引与验证门禁

### 8.1 关键源码文件

| 文件 | 职责 |
| --- | --- |
| [`.vitepress/theme/styles/tokens.css`](.vitepress/theme/styles/tokens.css) | 全站亮/暗色单色令牌、字体栈与 VitePress `--vp-*` 映射唯一真源 |
| [`.vitepress/theme/styles/tailwind.css`](.vitepress/theme/styles/tailwind.css) | Tailwind v4 `@theme inline` 语义工具类与作用域样式（禁用 Preflight） |
| [`.vitepress/theme/docs-theme.css`](.vitepress/theme/docs-theme.css) | 阅读页 `216px` 无滚动条侧栏、统一 `900px` 栏宽、正文/加粗/行间代码排版 |
| [`.vitepress/theme/docs-home.css`](.vitepress/theme/docs-home.css) | 首页 `1440px` 容器、无边框顶栏、Display 排印与按钮原语 |
| [`.vitepress/theme/components/DocOutlineDrawer.vue`](.vitepress/theme/components/DocOutlineDrawer.vue) | 桌面端非常驻右上角大纲抽屉 |
| [`.vitepress/markdown/cjk-emphasis.ts`](.vitepress/markdown/cjk-emphasis.ts) | `markdown-it` CJK 标点边界加粗解析扩展 |
| [`.vitepress/theme/components/home/`](.vitepress/theme/components/home/HomeHero.vue) | 首页五板块与 React + Motion 交互工作台模拟岛 |

### 8.2 必跑校验命令

修改主题样式、版式或 Markdown 渲染后，执行以下校验：

```bash
pnpm check:tokens
node --test scripts/home-motion.test.mjs scripts/cjk-emphasis.test.mjs
pnpm build
node scripts/check-home-quality.mjs http://127.0.0.1:4188/ --check-scroll --json
node scripts/check-reading-layout.mjs capture http://127.0.0.1:4188/ /tmp/reading-baseline.json
node scripts/check-reading-layout.mjs verify http://127.0.0.1:4188/ /tmp/reading-baseline.json
```
