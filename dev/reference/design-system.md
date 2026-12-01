---
title: 设计系统（Design System）
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-10-19
---

# 设计系统（Design System）

本页涵盖两套相互独立但职责互补的设计系统：**Web 标注应用**（`apps/web`，基于 Tailwind CSS + shadcn/ui，占本页主要篇幅）与**文档站**（`docs-site`，基于 VitePress，见文末[文档站设计令牌](#documentation-site-tokens-vitepress)）。二者不共享样式表。

Web 应用采用 Tailwind CSS 搭配本地维护的 shadcn/ui 原语。运行时主题变量统一定义在 `apps/web/src/styles/shadcn.css`，组件样式必须消费 Tailwind 语义工具类或 `--sc-*` CSS 变量。

共享筛选控件、URL 状态同步与查询/操作作用域规范详见[筛选状态与结果作用域](./filtering.md)。

<span id="theme-tokens" aria-hidden="true"></span>

## 主题令牌（Theme Tokens）

产品和文档站共享明暗配色规则，不共享样式表。亮色页面为 `#fafafa`、表面为白色、主墨为 `#171717`；暗色页面为 `#08090a`、表面为 `#0f1011`、主墨为白色。产品组件通过 `shadcn.css` 的角色令牌读取这些颜色，不直接引用文档站 CSS。

| 用途           | 变量令牌 / Tailwind 类名                                                |
| -------------- | ----------------------------------------------------------------------- |
| 页面背景       | `--sc-background` / `bg-background`                                     |
| 卡片表面       | `--sc-card` / `bg-card`                                                 |
| 浮层表面       | `--sc-popover` / `bg-popover`                                           |
| 主文本         | `--sc-foreground` / `text-foreground`                                   |
| 正文、次要操作、提示 | `text-body`、`text-secondary-foreground`、`text-muted-foreground` |
| 弱化背景表面   | `--sc-muted` / `bg-muted`                                               |
| 细分隔边框     | `--sc-border` / `border-border`                                         |
| 主操作按钮     | `--sc-primary` / `bg-primary text-primary-foreground`                   |
| 主操作悬停     | `--sc-primary-hover` / `hover:bg-primary-hover`                         |
| 当前项／悬停底 | `bg-selected` / `bg-accent`；选中项另用勾、短线或明确标签识别            |
| 正文链接       | `text-foreground underline`；静止时也能识别，不只在悬停时加下划线        |
| 键盘焦点       | `--sc-ring`；与边缘间隔 2px 的 2px 主墨轮廓，与选中和校验状态独立       |
| 危险/错误状态  | `--sc-status-danger` / `text-status-danger bg-status-danger-soft`       |
| 警告／需关注   | `--sc-status-caution` / `text-status-caution bg-status-caution-soft`    |
| 成功/完成状态  | `--sc-status-positive` / `text-status-positive bg-status-positive-soft` |
| 信息/AI 状态   | `--sc-status-info` / `text-status-info bg-status-info-soft`             |
| 一般信息提示   | `--sc-status-info-alt` / `text-status-info-alt bg-status-info-alt-soft` |
| 搜索命中高亮   | `--sc-mark` / `bg-mark text-mark-foreground`                            |
| 工作台：图像   | `--sc-stage-image` / `text-stage-image bg-stage-image-soft`             |
| 工作台：视频   | `--sc-stage-video` / `text-stage-video bg-stage-video-soft`             |
| 工作台：3D点云 | `--sc-stage-threed` / `text-stage-threed bg-stage-threed-soft`          |
| 遮罩背景模糊   | `--sc-overlay-blur` / `backdrop-blur-overlay`                           |

Web 应用的暗色模式由 `<html data-theme="dark">` 驱动。`shadcn.css` 已将 Tailwind 的 `dark:` 变体定向到该属性，因此组件应直接使用 `dark:` 工具类，严禁在 `apps/web` 中引入 `.dark` 类选择器。

<span id="semantic-color" aria-hidden="true"></span>

## 语义色彩（Semantic Color）

主操作采用黑白反转，同一操作区只突出一个下一步。常规导航、筛选、计数和 AI 页里的通用操作保持中性；颜色表达业务状态时，也提供文字、图形或图标。数据色独立：曲线用 `chart-*`，工作台画布上的选择高亮用 `--sc-canvas-selection`，不随按钮或焦点环改色。

| 业务语义        | 基础色相  | 语义工具类组合                                 |
| --------------- | --------- | ---------------------------------------------- |
| 失败 / 破坏性   | `rose`    | `bg-status-danger-soft text-status-danger`     |
| 警告／需关注    | 琥珀      | `bg-status-caution-soft text-status-caution`   |
| 成功／健康运行  | 信号绿（亮 `#297a3a`，暗 `#27a644`） | `bg-status-positive-soft text-status-positive` |
| AI / 模型推理   | `violet`  | `bg-status-info-soft text-status-info`         |
| 一般信息提示    | `sky`     | `bg-status-info-alt-soft text-status-info-alt` |

- **状态徽标（Status Chips）**：统一使用语义浅色背景（`*-soft`）搭配同名状态文字色，需要快速扫视提示时可加一个小号 `bg-current` 圆点。严禁手写成对的裸色相类（如 `text-rose-600 dark:text-rose-400`），应直接消费读取 `shadcn.css` 的状态工具类。
- **搜索高亮与模态标识**：列表面板中的搜索命中文本使用 `bg-mark text-mark-foreground`（暖色实心底配深色字），保证亮暗主题下均清晰可读。模态标识色（`image` / `video` / `threed`）独立于状态色，仅在混合多模态视图（如快捷键面板的“全部类型”筛选）中区分命令所属的工作台，切勿将其复用于任务状态。
- **遮罩模糊与 3D 画布例外**：居中弹窗统一使用 `backdrop-blur-overlay` 工具类使浮动面板与模态框保持一致的背景模糊度。唯一例外是 **3D/点云工作台**：对正在进行软件光栅化或高频渲染的画布施加 `backdrop-filter` 会阻塞浏览器合成器回收，因此 3D 工作台浮层仅保留半透明压暗（dim）而不启用背景模糊。

<span id="type-scale" aria-hidden="true"></span>

## 字号阶梯（Type Scale）

应用采用紧凑型字号阶梯。请优先使用命名语义字号类，禁止在组件中直接编写任意像素字号类（如 `text-[13px]`）：

| 类名        | 字号 | 适用场景                               |
| ----------- | ---: | -------------------------------------- |
| `text-2xs`  | 10px | 极紧凑辅助徽标与元数据                 |
| `text-xs`   | 12px | 小号标签、表格表头、次级元数据、辅助说明 |
| `text-sm`   | 14px / 13px | 管理视图默认正文 `14px/20px`；工作台密度（`[data-density="workbench"]`）`13px/18px` |
| `text-md`   | 16px | 页面区块标题（`PageSection` 的 `h2`）   |
| `text-xl`   | 24px | 一级页面标题（`PageHeader` 的 `h1`）   |
| `text-stat` | 24px | 仪表盘核心统计指标数字                 |

少量历史迁移保留的精确尺寸类（`text-3xs`、`text-micro`、`text-ui`、`text-control-xl`）仅用于特定控件细节。若确需新增字号，请在 `shadcn.css` 中定义命名令牌后再使用。

<span id="z-index-scale" aria-hidden="true"></span>

## 层级阶梯（Z-Index Scale）

请使用语义化 `z-*` 工具类，禁止硬编码裸数字层级（如 `z-50` 或 `z-[999]`）：

| 类名                                         |        数值 | 适用场景                                    |
| -------------------------------------------- | ----------: | ------------------------------------------- |
| `z-local-1` ... `z-local-6`                  |     1 ... 6 | 画布或 3D 视口内部的局部紧凑叠放            |
| `z-base`                                     |          10 | 页面内局部抬升元素                          |
| `z-dock` / `z-dock-control`                  |     14 / 15 | 工作台停靠区（Dock）与停靠控制条            |
| `z-local-overlay`                            |          20 | 局部菜单与拖拽缩放手柄                      |
| `z-popover` / `z-popover-elevated`           |     30 / 55 | 需浮于局部面板之上的气泡卡片                |
| `z-dropdown`                                 |          50 | 下拉菜单与 Select 弹层内容                  |
| `z-modal`                                    |          50 | 基于 Radix 叠放上下文的模态框遮罩与内容     |
| `z-floating`                                 |          50 | 工作台浮动面板（Floating Panels）           |
| `z-tooltip`                                  |          50 | Tooltip 提示内容与箭头                      |
| `z-drawer-backdrop` / `z-drawer`             |     60 / 61 | 自定义抽屉（Drawer）遮罩与内容              |
| `z-notification-backdrop` / `z-notification` |   200 / 201 | 通知中心弹层与角标                          |
| `z-workbench-modal`                          |        1000 | 工作台内部阻塞式对话框                      |
| `z-app-drawer-backdrop` / `z-app-drawer`     | 1099 / 1100 | 应用外壳级抽屉（如快捷 Bug 反馈）遮罩与内容 |

<span id="rules" aria-hidden="true"></span>

## 样式编码铁律（Rules）

- **禁止裸色值**：组件 `className` 中不得出现 `#hex`、`rgb(...)`、`oklch(...)` 或 Tailwind 任意颜色工具类（画布/数据可视化着色与阴影 rgba 属于极窄例外）。
- **禁止遗留变量**：CSS Modules 中严禁读取已废弃的 `var(--color-*)`，一律使用 `--sc-*`。
- **禁止一次性状态色**：页面内不得自行拼凑状态色彩，必须复用上文定义的语义状态工具类。
- **禁止任意像素字号与裸层级**：统一使用紧凑字号阶梯与语义 `z-*` 工具类。
- **优先使用本地原语**：底层交互行为优先复用 `apps/web/src/components/shadcn/ui/` 中的原语；`@/components/ui/*` 仅作为保持现有应用 API 兼容的薄封装层。

<span id="copy-actions-for-errors-and-logs" aria-hidden="true"></span>

## 错误与日志复制控件

- **`@/components/ui/CopyableError`**：用于展示 API 报错、Worker 失败详情与运行时诊断信息。向 `message` 传入完整的原始字符串（`preview` 与 `truncate` 仅影响视觉截断）。在已有摘要或可交互卡片旁使用 `iconOnly` 模式，并确保复制按钮位于链接或其他按钮外部。单文件错误需保留上下文标识符；普通表单校验或常规状态文案不要替换为诊断复制控件。
- **`@/components/ui/CopyButton`**：用于日志面板或堆栈工具栏的专用复制按钮。文案需准确描述复制范围（例如训练日志复制的是“当前已加载的日志块”而非全部历史归档），并保持日志内容本身可选中、可滚动。两个组件共享剪贴板回退逻辑并自动阻止行点击、表单提交与键盘事件冒泡；Toast 适配器同样为错误通知提供带完整标题与详情的复制操作。

<span id="copy-actions-for-technical-identities" aria-hidden="true"></span>

## 技术标识与哈希复制控件

- **`@/components/ui/CopyValueButton`**：用于复制不透明哈希（Hash）与内部 UUID。传入完整原始 `value`、ID 类型设置 `kind="id"`（默认为哈希），并提供包含字段语义的无障碍 `label`（如 `复制权重哈希`）。视觉上呈现为紧凑复制图标，悬停与键盘聚焦时 Tooltip 显示 `复制哈希` 或 `复制 ID`，触控设备自动获得更大的点击热区。
- **焦点与上下文保持**：剪贴板回退控件挂载在当前聚焦的 `dialog` 或 `alertdialog` 内部以维持焦点陷阱（Focus Scope）。证据对比视图会复制当前对比项持久化的原始标识（含已不在实时下拉列表中的历史候选）。
- **排版与同名消歧**：复制按钮始终与字段标签或对象名称保持同行（含窄屏布局），作为链接、下载按钮和复选框标签的兄弟节点，切勿嵌套在其它可交互控件或原生 `<option>` 内。当对象名称可能重复时，需在名称旁保留可读的区分标识并带入弹窗标题与无障碍名称中。

<span id="decision-dialogs" aria-hidden="true"></span>

## 阻塞式决策对话框（Decision Dialogs）

确认操作、破坏性操作、多选分支与必填原因输入统一使用 `@/components/ui/decisionDialog`（`confirmDialog` / `choiceDialog` / `inputDialog` / `alertDialog`），由全局唯一的 `<DecisionDialogHost />` 渲染。该宿主同时挂载在 `App.tsx` 的两个 `ToastRack` 旁，确保脱离 `AppShell` 的全屏工作台路由也能正常弹出。内容型弹窗（表单、预览、多区块面板）继续使用 `components/ui/Modal`；浏览器原生 `beforeunload` 因必须同步阻塞而保留原生实现。

- **ESLint 门禁**：`apps/web/src` 的产品代码不能直接使用全局 `confirm`、`alert`、`prompt`，也不能通过 `window` 或 `globalThis` 读取这些原生对话框。改用上面的应用内弹窗。局部同名的操作函数、测试替身和 `beforeunload` 不受这一门禁限制。
- **文案与焦点规范**：采用“动词 + 对象 + 后果”三段式表达——标题写明动作与对象（如 `删除数据集`），描述说明影响范围与不可逆后果，确认按钮使用明确动词。危险操作采用克制的语义色（`text-status-danger bg-status-danger-soft` 图标容器），默认聚焦“取消”按钮；普通确认默认聚焦“确认”按钮，`Esc` 与点击遮罩均视为取消。

<span id="filter-presentation" aria-hidden="true"></span>

## 筛选器视觉与交互规范

- **统一入口与图标**：筛选入口统一使用 `Icon name="filter"` 漏斗图标（而非加号或齿轮），展开式筛选使用 `components/filters/FilterTrigger`，行内范围切换使用 `FilterGroup`。为 SVG 显式指定尺寸类（常规控件 `size-4`，紧凑面板 `size-3`）。
- **响应式容器（`FilterPanel`）**：桌面端为附着在触发器旁的非模态受控 Popover（8px 触发间距、12px 视口安全边距，仅内容区滚动），窄屏自动切换为底部抽屉（Sheet），跨断点切换时由父级保留草稿态。
- **原子组件复用**：优先复用 `FilterToggle`、`FilterSelect`、`FilterSection` 与 `ActiveFilterChip`。已生效筛选标签的移除按钮必须作为兄弟节点而非嵌套按钮；高频筛选项保持行内展示，复杂的 Data Manager 组合表达式置于工具栏下方。状态重置、历史记录与分页规则详见[筛选状态与结果作用域](./filtering.md)。

<span id="icon-semantics" aria-hidden="true"></span>

## 业务列表

表格与列表行复用 `components/ui/listStyles`：语义卡片背景、统一边框与分隔线、弱化表头、紧凑行间距和悬停状态。数值列可按业务需要右对齐，宽表格在容器内横向滚动，不撑宽整页。列表末尾使用 `ListPagination`，默认 20 行，提供 10／20／50／100 行和上一页／下一页；空结果保留控件，读取中禁用操作。分页、计数及筛选依赖见[筛选状态与结果范围](./filtering.md#数量与操作范围)。

## 下拉菜单的提示与选项

原生 `select` 中的「请选择」「加载中」「暂无可用项」使用 `<option disabled hidden>`，保留当前字段的提示显示，但不进入可选列表。共享主题根据被选中的 `disabled hidden` 选项自动应用 `--sc-muted-foreground`；真实选项恢复 `--sc-foreground`，禁用选项保持弱化。此规则同样适用于保留非空执行 ID 的临时提示，不依赖提示文案或空字符串判断。

「全部」「不绑定」「首次划分」等具有业务含义的空值仍为正常选项。需要撤销选择时，提供明确的取消／清除按钮或「退出当前分段」动作，不能让隐藏提示兼任清除入口。清除比较基线时同步重置其类别、页码和变化筛选；保留当前数据版本。异步加载、分页或权限变化时，继续保留已有精确 ID，不自动改选列表中的第一项。

选项只放辨识条目所需的名称、状态及来源；用途、操作指导等说明放在控件下方，以弱化文字展示，必要时通过 `aria-describedby` 关联。空列表按业务状态禁用控件。Radix Select 使用 `SelectValue` 的 `placeholder`，提示不应创建为 `SelectItem`，Trigger 已内置占位文字样式。

浏览器回归使用 `pnpm --filter web test:e2e:layout --grep 'native prompts|real empty filter|Radix placeholders'`，覆盖明暗主题、窄屏、键盘选择、普通空值筛选和类别绑定清除，夹具不依赖 API 或数据库。

## 图标语义规范（Icon Semantics）

应用以 Lucide 作为主图标库，`components/ui/Icon.tsx` 统一渲染 Lucide 图标与 `annotationIcons.ts` 中的少量标注专用图标（共用 24px 网格、`currentColor`、描边宽度与无障碍装饰属性）：

- **跨页语义一致**：相同动作（搜索、保存、删除）在不同页面复用同一图标，不追求全局图标唯一；但在同一导航栏或工具组内，不同选项必须具备清晰的轮廓区分度，不能仅靠颜色或角标区分。
- **消费既有注册表**：侧边栏导航描述符、画布工具（经由 `TOOL_REGISTRY` / `ALL_TOOLS` 的 `ToolMeta.icon`）与项目配置工具组（`TOOL_UNIT_GROUPS`）是图标的唯一真源，消费方不得另建平行映射表。
- **标注工具图形约定**：图像与视频单帧工具共享基础几何图形；多边形/折线轨迹增加尾帧轮廓，Mask 轨迹结合区域轮廓；旋转框使用带手柄的倾斜矩形，关键点使用连接节点；Mask 涂抹使用画笔，智能涂鸦使用带标记笔触，画布评论保留铅笔，剪刀用于裁剪与点云框选。

## 滚动区域与布局稳定性

原生纵向滚动区域使用 `scrollbar-gutter: stable`，在短内容和长内容之间保持相同的内容宽度。应用的共享策略位于 `apps/web/src/styles/scrollbars.css`，由 `shadcn.css` 加载：

- Tailwind 的 `overflow-auto`、`overflow-y-auto`、`overflow-scroll`、`overflow-y-scroll` 已统一扩展，响应式和状态变体也会保留这项行为。
- CSS Modules 中自行声明的 `overflow: auto/scroll` 或 `overflow-y: auto/scroll` 必须同时声明 `scrollbar-gutter: stable`。无高度约束的代码块、宽表格和横向标签栏使用 `overflow-x-auto` / `overflow-x: auto`。
- 独立页面的根节点和原生 `textarea` 预留滚动条空间；主应用壳层和全屏工作台关闭根节点预留，由内部滚动区域承担。不要给所有元素统一设置 gutter，`overflow: hidden` 的画布和裁剪容器也会因此损失宽度。
- Radix 弹窗打开时保留根节点 gutter，并在支持该属性的浏览器中关闭 `react-remove-scroll-bar` 额外的 body 右外边距补偿，避免重复空白；滚动锁和焦点管理仍由 Radix 负责。
- Radix ScrollArea、隐藏原生滚动条的工具栏及 Dockview 自绘滚动条不需要额外预留；Dockview 原生纵向标签溢出菜单单独覆盖。编辑器的纵向预留由受高度约束的外层负责，内部横向代码区保持原有空间。

文档站独立在 `docs-theme.css` 中覆盖根节点、侧栏、移动导航、菜单、目录下拉和搜索结果；保留横向表格、代码块及隐藏滚动条目录的行为。隔离在 iframe 内的 API Reference 由 `public/api-reference.html` 为其根节点及 Scalar 原生滚动容器单独设置 gutter。

运行 `pnpm --filter web test:e2e:layout` 可在无 API、无数据库的浏览器夹具中验证长短内容切换、弹窗滚动锁、工作台画布及自绘／横向滚动。该测试使用真实共享样式和本地组件，覆盖桌面明暗主题与窄屏，并显式保留原生滚动条。

<span id="validation" aria-hidden="true"></span>

## 样式门禁校验（Validation）

修改前端样式后，必须运行 Web 令牌门禁与 Lint 检查：

```bash
pnpm --filter web lint:css-tokens
pnpm --filter web lint
```
`lint:css-tokens` 会扫描 Tailwind 类名中的裸色值与暗色配对写法，对未使用语义工具类的状态色、任意像素字号或裸数字 `z-index` 发出告警，并在 CSS 读取遗留 `--color-*` 变量时直接报错拦截。

## 管理页面结构（Management Page Shell）

侧栏一级页面共用统一骨架，禁止各页手写页面容器、裸 `<h1>` 或自定义页级页签：

```text
<main>
└─ Page                    最大宽度 1480px，居中；padding 20px 28px 40px（<=900px 为 16px 16px 24px）；layout="flow" | "fill"
   ├─ PageHeader           mb-5；title 读取 NAV.<id>.label，description 必填，可选 meta / actions / notice
   ├─ PageTabsList / PageNavTabs（可选）  线形页签，整宽底线，mb-5；位于页头正下方（y=96）
   └─ 视图主体             可选 StatStrip + StatCard、工具栏、列表面板与 ListPagination 或 PageSection
```

| 层级     | 组件／元素            | 字号阶梯                    | 用途                       |
| -------- | --------------------- | --------------------------- | -------------------------- |
| 页面标题 | `PageHeader` 的 `h1`  | `text-xl font-semibold`     | 与侧栏 `NAV.<id>.label` 一致 |
| 区块标题 | `PageSection` 的 `h2` | `text-md font-semibold`     | 概览页与控制台分区         |
| 面板标题 | `h3`                  | `text-sm font-semibold`     | 列表面板、图表面板内部     |
| 辅助说明 | `p`                   | `text-sm` / `text-xs` muted | 说明文字、提示与计数       |

统计指标优先使用 `StatStrip` + `StatCard` 扁平分隔条，避免用带边框与悬停上浮的卡片包裹指标；独立服务状态卡等实体对象除外。页头、标题来源及 `Page` 的 `className` 禁用规则由 `pnpm --filter web lint:page-shell`（`apps/web/scripts/check-page-shell.mjs`）静态校验并随 `pnpm --filter web lint` 执行。
<span id="documentation-site-tokens-vitepress" aria-hidden="true"></span>

## 文档站设计令牌（VitePress）

文档站（`docs-site`）运行在 VitePress 1.6 与 Vue 3.5 之上，**不引入** Web 应用的 `shadcn.css` 或 React 运行时依赖，而是在样式语义与图标家族上与主仓保持一致。样式底层采用 **Tailwind CSS v4**（仅导入 `theme.css` 与 `utilities.css`，禁用 Preflight 以保护 `.vp-doc` 正文排版）+ **`@radix-ui/colors`**（`slate` 中性色阶、Alpha 框线与 `indigo` / `violet` / `jade` / `amber` / `ruby` / `sky` 语义阶梯），交互与图标层采用 **`reka-ui`**、**`motion-v`** 与 **`lucide-vue-next`**。

全站采用统一的克制视觉语言，首页与正文阅读页共享同一套语义令牌，不再在首页使用独立的高饱和海报色板：

| 层级       | 样式文件                                 | 作用范围                       | 职责说明                                                                                       |
| ---------- | ---------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| 令牌真值层 | `.vitepress/theme/styles/tokens.css`     | 全站（首页、阅读页、演示组件） | 引入 `@radix-ui/colors`，定义 `--yoao-*` 语义色板、主题强调块与 `--vp-*` 映射                  |
| 工具类层   | `.vitepress/theme/styles/tailwind.css`   | 首页、演示组件与预览页         | 注册 `@theme inline` 语义工具类与 `.yoao-ui` 作用域基础规则，跳过 Preflight                    |
| 阅读层     | `.vitepress/theme/docs-theme.css`        | 全部正文阅读页与导览页         | 控制 256px 侧栏、760px 正文、1040px 导览容器、表格滚影、代码块与图片灯箱，消费 `--yoao-*` 令牌 |
| 首页壳层   | `.vitepress/theme/docs-home.css`         | 仅限首页容器与微动效关键帧     | 负责全宽页容器重置、半透明顶栏磨砂与轻量 SVG 脉冲关键帧                                        |
| 图表适配层 | `.vitepress/theme/mermaid-zoom.css`      | Mermaid 缩放容器               | 明暗主题下的节点、连线与缩放按钮颜色，消费 `--yoao-*` 令牌                                     |

- **主题强调预留（Theme Plugin Ready）**：`.vitepress/theme/styles/tokens.css` 顶部将品牌主按钮（`--yoao-primary*`）、链接强调色（`--yoao-accent*`）与签名渐变（`--yoao-signature-gradient`）收口到单独的 Theme Accent Block，主仓未来完成主题插件化重构时只需在一个位置替换。
- **语义对齐**：AI 候选与交互提示统一使用 `violet`（`--yoao-ai*`），状态反馈复用 `jade`（`--yoao-positive*`）、`amber`（`--yoao-caution*`）、`ruby`（`--yoao-danger*`）与 `sky`（`--yoao-info*`）。
- **代码化交互演示套件**：`.vitepress/theme/components/demo/` 提供 `DemoFrame`、`DemoSkeleton`（骨架 UI 降噪）与 `DemoCursor`，配合 `FrameSection` 与 `DotFieldCanvas` 支撑首页交互工作台和正文流程模拟演示；`ProductProof.vue` 保留真实产品视频与截图。
- **暗色模式选择器**：VitePress 通过 `html.dark` 切换暗色模式，与 `@radix-ui/colors` 暗色样式表的 `.dark` 选择器及 Tailwind `@custom-variant dark` 直接对齐。
- **纯本地字体栈**：`--docs-font-sans` 与 `--docs-font-mono` 均为纯系统/本地字体栈，严禁注入运行时外部网络字体。
- **内部组件字典与门禁**：内部预览页 `/_components`（`ComponentsPlayground.vue`，已从导航覆盖与 sitemap 排除）集中展示实时明暗令牌、Frame Rails 与全部交互演示组件；修改 `.vitepress/theme/` 后运行 `pnpm check:tokens` 拦截除 `tokens.css` / `tailwind.css` 之外的硬编码 `#hex` 与 `rgb()` 色值。

<span id="documentation-reading-layout" aria-hidden="true"></span>

### 文档阅读版式（Reading Layout）

`DocsLayout.vue` 通过 VitePress 默认主题的公开插槽扩展阅读体验，在正文标题上方注入所属文档域链接与文档类型标签，并挂载导航栏品牌图标右键快捷菜单（`BrandLogoMenu.vue`）：

| 版式要素   | 阅读层设计规格                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------- |
| 左侧导航栏 | 桌面端宽 `256px`；按任务分组、原生当前分支展开，采用 `--yoao-accent` 高亮文本与柔和激活背景    |
| 正文容器   | `--docs-reading-width: 760px`；单栏连续阅读流，宽表格与代码块在局部容器内横向滚动              |
| 右侧大纲栏 | `--docs-outline-width: 200px`；展示 `H2`/`H3` 层级、支持长标题换行与平滑过渡章节指示条         |
| 栏目导览页 | `pageClass: docs-hub-page` 且 `aside: false`；宽 `1040px`，任务入口卡片置于参考索引之前        |
| 标题与正文 | 本地无衬线 `H1`（桌面 `34px` / 移动 `28px`）；`H2`/`H3`（`22px`/`18px`）；正文 `16px/1.78`     |
| 表面与圆角 | 扁平阅读画布与细线边框；小控件圆角 `--yoao-radius-sm`（`6px`），卡片/媒体 `--yoao-radius`（`10px`） |

顶部菜单与桌面侧边栏在 `960px` 断点启用，右侧目录大纲在 `1280px` 断点启用。修改阅读层 CSS 后，请使用 `scripts/check-reading-layout.mjs` 捕获并校验历史锚点、正文计算宽度及亮/暗主题表现（详见[编写与维护文档](../how-to/write-documentation)）。
