---
title: 设计系统（Design System）
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-31
---

# 设计系统（Design System）

YOAO 主应用（`apps/web`）的完整设计系统规范已迁至主仓库根目录：

- **主应用规范真源**：[YOAO/DESIGN.md](https://github.com/YOAO-Labs/YOAO/blob/dev/DESIGN.md)（令牌真源 `apps/web/src/styles/shadcn.css`）
  - 覆盖主题令牌（`--sc-*`、`data-theme="dark"`）、语义色彩、字号与层级阶梯、样式编码铁律、复制控件、阻塞式决策对话框、筛选器、虚拟列表、滚动区域稳定性、双层动效架构、样式门禁（`lint:css-tokens` / `lint:pagination` / `lint:page-shell`）以及管理页面结构（`Page` / `PageHeader` / `StatStrip`）。
- **配套参考**：[筛选状态与结果作用域](./filtering) · [图标语义规范](./icon-conventions)
- **文档站自身规范**：VitePress 文档站的设计令牌、首页五段结构与阅读版式以本仓库根目录 [DESIGN.md](https://github.com/YOAO-Labs/YOAO-Docs/blob/main/DESIGN.md) 为准。
