---
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# BUG 反馈管理

工单用于追踪用户在工作台及业务页面提交的缺陷反馈。

::: tip 自动附带诊断上下文
用户通过内置反馈入口提交时，系统会**自动附带最近 10 条 API 调用日志、console error、当前路由与视口尺寸**，无需手工抓 HAR 或 DevTools 截图。
:::

## 权限与入口边界

- **`super_admin`**：拥有侧边栏 `/bugs` 完整管理入口，可改处理状态、分派、关联重复工单与填写处理结果。
- **`project_admin`**：可查阅和筛选工单列表，无侧边栏管理入口。
- **普通提交者**：仅可查看并编辑自己工单的标题、描述和严重程度（均不可清空为 `null`），不可修改处理状态或处理结果；「设置 → 我的反馈」仅展示最近 **20 条只读记录**，查看详情与评论须回到反馈入口。

## 内容、截图与附件约束

- **字数与快捷键**：描述上限 **20,000 字符**（含系统追加的诊断内容），评论上限 **10,000 字符**；评论支持 `Ctrl / Cmd + Enter` 提交。
- **截图附件**：每单最多 **5 张**，单张上限 **10 MiB**，仅限 **PNG / JPEG / WebP**（服务端复验真实格式与像素数，上限 **4,000 万像素**）。
- **附件权限与保留期**：附件只能绑定上传者自己的工单；上传/读取/删除实时校验账号与原始 API 密钥，账号停用或密钥吊销/轮换/到期后未完成操作被中止。附件保留 **180 天**，到期后记录保留但原文件不可下载；历史未登记附件须重新上传，系统不从当前存储位置猜测文件。

## 状态、重开机制与限流

状态包含 `new`（未分诊）/ `triaged`（已确认）/ `in_progress`（处理中）/ `fixed`（已修复）/ `wont_fix`（不修复）/ `duplicate`（重复）；严重度为 `low` / `medium` / `high` / `critical`。支持以 Markdown 导出当前筛选结果（`/api/v1/bug_reports?format=markdown&status=new`）。

**重开机制仅由提交者评论触发**：

- 提交者在 `fixed` / `wont_fix` / `duplicate` 工单上发表评论时，工单自动转为 `triaged`，`reopen_count + 1`（列表显示 `↻N` 徽标），并写 `bug_report.reopened` 审计日志。
- **管理员手动切换状态不会触发重开逻辑**，也不计入 `reopen_count`。
- **速率限制**：同一用户对同一工单每日最多重开 **5 次**（超限返 `429`）；整体评论限 **60 次/小时**。

## 通知事件

相关站内通知为 `bug_report.commented`、`bug_report.status_changed`、`bug_report.reopened`，可在「设置 → 通知偏好」单独静音，规约见[审计与通知](../../dev/concepts/audit-and-notifications)。
