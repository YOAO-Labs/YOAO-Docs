---
title: 超级管理员手册
audience: [super_admin]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 超级管理员手册

本章节仅覆盖 `super_admin` 专属或超管视角下的平台级规则（跨项目治理、全局注册表、运行时观测、审计与系统健康）；项目级 AI 与日常标注操作见对应业务章节。

- `/overview` 平台概览用于运营总览（待办提醒条在全为 0 时自动隐藏；统计刷新失败时保留上次成功加载的数据并允许重试），DB/Redis/对象存储（RustFS / S3）/Celery 探活见独立的[系统监控](./system-monitoring)。个人版（`YOAO_EDITION=personal`）不启用团队管理，隐藏 `/users`、`/audit`、`/admin/people` 与 `/admin/analytics`。

<DocsVideo
  src="/media/superadmin/platform-overview.mp4"
  poster="/media/superadmin/platform-overview-poster.webp"
  alt="超级管理员平台概览依次展示平台 KPI、项目与角色分布、注册趋势、模型成本、近期审计和全平台项目"
  caption="从平台规模下钻到运营活动：核对注册来源、ML 调用与成本、近期业务事件，并比较图片、视频和 3D 点云项目的当前状态。"
/>

## 标注员绩效口径（`/admin/people`）

列表卡片与个人详情抽屉使用**两套不同口径**，核对数据时注意区分：

- **列表卡片圆环**：产能、质量和活跃三个**团队分位**的均值；CSV 导出沿用列表的三个分项，不导出详情分。其中活跃分固定比较自 6 天前 UTC 零点起累计的任务事件记录时长（按整分钟计，无记录按 `0` 参与比较），**不随周期筛选变化**。
- **详情抽屉个人综合分**：不与团队比较，也不计入记录时长。仅按同一成员、同一项目范围、所选周期内的两项计算：有效标注条数（上限按 100 计）与质量分（`100 - floor(发生过重开的提交占比百分点)`）。有提交时等权平均并四舍五入；无提交时质量显示「—」，综合分仅取产能；均无时为 `0`。API 中无质量样本时保留整数兼容值 `quality_score: 100`，须以 `first_pass_yield: null` 区分无样本；`active_minutes` 保持 `null`。
- **时间窗口与权限**：详情评分严格按 **UTC** 计算——今日（当日 00:00 起）、7 天（6 天前 00:00 起）、4 周（28 天前 00:00 起）、1 个月（30 天前 00:00 起），均截至查询时刻；抽屉的 4 周历史趋势按自然周展示，不参与当前周期评分。超管可选单项目或全局，项目管理员仅限本人负责项目。

## 职责导航

| 治理域 | 文档 |
| --- | --- |
| 用户、角色与离职交接 | [用户与权限](./user-management) |
| 存储位置、站点 Agent 与九用途映射 | [存储位置与连接器](../datasets/storage-connections) · [跨网络站点与 Agent](../datasets/site-agents) · [九用途映射与受控切换](../datasets/purpose-bindings) |
| 容量盘点、回收与迁移准备 | [存储诊断与容量账目](../datasets/storage-operations) · [原件访问、归档与保留回收](../datasets/lifecycle-and-retention) · [对象存储迁移准备](../datasets/storage-migration) |
| 插件市场（`/plugins`） | [插件生态与管理](/plugins/manage/) · [官方插件目录](/plugins/official/) |
| 模型服务注册、市场与基准 | [模型服务注册](./ml-backend-registry) · [模型市场](./model-market) · [模型服务性能基准](./ml-backend-performance) |
| 失败预测与公共模板 | [失败预测排查](./failed-predictions) · [公共模板治理](../projects/project-templates#公共模板治理) |
| 审计、监控、分析与反馈 | [审计日志](./audit-logs) · [系统监控](./system-monitoring) · [离线分析](./analytics) · [Bug 反馈](./bug-management) |

## 与项目管理员的权限边界

| 能力 | `project_admin` | `super_admin` |
| --- | --- | --- |
| 创建项目 / 数据集与获授权来源 | 仅自建与获授权存储位置 | 全局 |
| 登记受控服务器目录、站点 Agent、切换九用途映射 | ❌ | ✅ |
| 全站存储容量盘点、原件回收与迁移准备 | ❌ | ✅ |
| 启用 / 停用项目模型服务 | 仅自管项目中已注册服务 | 任意项目 |
| 注册 / 编辑 / 删除全局模型服务与服务池 | ❌ | ✅ |
| 模型市场 | 仅项目相关目录与只读服务池/实例 | 全部（含服务池、GPU 资源、问题中心） |
| 插件市场（`/plugins`） | 浏览目录、设置个人主题和通知订阅、为本人管理的兼容项目启用推理服务、查看脱敏实例。可启动超级管理员已核验的实例，查看本人发起的容器启动进度 | 另可管理插件和内置通知渠道、更新直连凭据、卸载或断开服务、检查推理就绪状态、同步目录、部署容器和构建镜像 |
| [部署器和远端节点](/plugins/manage/) | 无管理入口，不能查看全局任务或其他人的启动进度 | 在「插件市场 → 部署器」管理部署主机和任务，在「智能与模型 → 远端节点」配对 SSH 主机 |
| 平台概览（`/overview`）、平台服务健康、离线分析 | ❌ | ✅ |
| 系统健康的性能监控（`/admin/health?tab=performance`） | ✅ | ✅ |
| 审计日志前端入口与导出 | ❌（API 列表限本人负责项目） | ✅ |
| Bug 反馈列表（`/bugs`） | 仅 API 查阅 | 侧边栏完整管理 |
