---
title: 筛选状态与结果范围
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-07
---

# 筛选状态与结果范围

应用共享筛选控件、值校验与 URL 状态机制；各业务页面保有字段、默认值、权限、请求参数与分页规则（Data Manager 表达式树不替代普通列表 API 参数）。使用说明见[使用筛选](../../user-guide/reference/filtering.md)。

## 前端职责与呈现层

| 层                                     | 职责                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------- |
| `components/filters/FilterBar`         | 字段搜索、条件芯片、快捷条件与清除入口（清除范围由调用方定）               |
| `components/filters/FilterValueEditor` | 编辑文本草稿，仅提交完整合法值（`0` 与 `false` 有效；残缺草稿不触发查询）  |
| `lib/filters/filterValues`             | 解析有限数字、数组、布尔与区间，保留原值类型                               |
| `hooks/useDebouncedValue`              | 服务端列表文本默认防抖 250ms；外部导航恢复立即更新                         |
| `hooks/useUrlFilterState`              | 解码当前 URL 并按页面 codec 原子更新/重置，不发请求、不替业务选默认值      |
| 页面 codec 与查询 hook                 | 参数白名单、默认值、依赖重置、query key、`AbortSignal` 与结果范围          |

- **呈现组件**：`FilterTrigger`（滑块图标 `slidersHorizontal`）、`FilterCombobox` / `DeferredFilterCombobox`（基于 `@ui-sdk/react/combobox` 原生顶层，支持容器内前缀标签、单选/多选/异步搜索与嵌套弹层防误关）、`FilterPanel`（桌面非模态 Popover / 窄屏底部 Sheet，仅管展示不持草稿）、`FilterGroup` / `FilterToggle` / `FilterSelect` / `ActiveFilterChip`（编辑与移除并列、标出无效条件，不用无 tabpanel 的 tablist）。项目页由 `ProjectFilterControl` 同步渲染入口，首次展开懒加载 `ProjectFilterPanel`（`ProjectFilterSummary` 保持独立同步，防主包膨胀；改动后须运行 `pnpm --filter web size`）。
- **静态门禁**：`pnpm --filter web lint:filters`（随 Web lint 执行）校验已纳入页面/面板使用 `components/filters` 对应导出。
- 恢复的无效条件须可见报错，不可静默丢弃导致结果扩大；已保存但不在建议列表中的枚举值保留并可移除。

## URL、防抖与请求生命周期

- URL 是页面级已应用条件的唯一真源；文本编辑 replace 历史记录，视图切换 push 历史。codec 只改自有键（保留布局/跳转等外部参数），区分缺键与显式空值（如审计 `detail_key` 存在时 `detail_value=` 表示有效空串）。
- 多字段草稿各自维护导航恢复标记，用户重新输入时清标记；写回前核对防抖值匹配当前草稿，防旧防抖值覆盖。
- 条件变更须在同次状态更新重置页码/cursor，禁止先带旧页码请求再跳首页。query key 含业务/账号身份与规范化条件，并传递 TanStack Query 的 `AbortSignal`（取消请求不弹错误）。

## Data Manager 表达式

支持空对象、根规则与嵌套 `AND`/`OR`：前端编辑保持原有次序与分组（**禁止布尔展平**，以免破坏同对象 `EXISTS` 语义）。独立关键词 `q` 作为顶层 `AND` 注入；仅独立 `task.keyword contains` 或顶层无歧义合取可提取至关键词框（`OR` 内关键词留原树）。URL 的 `filter`/`sort`/`columns` 使用 `{ "v": 1, "value": ... }`。结构上限与 SQL 规则见[Data Manager 查询与聚合](./data-manager-query.md)。

## 数量与操作范围

业务列表使用 `components/ui/ListPagination`（默认每页 20，可选 10/20/50/100；容量入 query key 并归零页码；空列表保留分页栏、加载中禁用；禁止对服务端单页再次客户端分页）；游标流式列表（如通知中心与 `/ai-pre/jobs`）统一复用 `VirtualListViewport` / `VirtualTableViewport` / `VirtualGridViewport` + `useVirtualInfiniteList` + `VirtualListFooter`，搭配后端 `apps/api/app/core/cursor.py` 纯 Keyset 游标协议实现滚底自动续载与单页失败行内重试。

| 数量       | 含义                                     |
| ---------- | ---------------------------------------- |
| 可见总量   | 权限允许访问的完整集合                   |
| 匹配总量   | 当前已应用条件匹配的完整集合（未截断）   |
| 已加载量   | 浏览器已取得的分页或本地快照             |
| 当前显示量 | 帧、来源或面板显示条件进一步过滤后的集合 |

- 同业务列表、计数与导出复用同一已应用参数与权限；不可将当前页长度展示为匹配总量。
- 工作台候选按「置信度 → 已接受/忽略 → 来源可见性 → 帧显示」过滤；批量采纳作用于当前任务已加载且符合来源/置信度/去重条件的候选（可跨帧），仅切换显示筛选不触发写操作。
- 持久化 `annotation.is_hidden` 控制画布可见性；帧筛选与来源可见性属任务级临时态；重置筛选不重新挂载持有未完成写操作的组件。

## 保留的业务差异

- 用户列表改条件清选择、翻页保跨页选择；预标历史队列保留显式累积选择。
- 选项搜索不清已选 ID；角色/项目/模型变更仅重置业务定义依赖。
- 通知分类仅筛已加载通知；全局搜索防抖 200ms，Python TUI 300ms。
- 工作台队列保留批次/未分批/退回重做范围；当前任务缺失时“当前任务”离线操作不回退为“全部任务”。
- 管理分析保留 7/30/90 天（默认 30 天）统一范围。
