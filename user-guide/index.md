---
title: 用户手册
pageClass: docs-hub-page
aside: false
audience: [annotator, reviewer, project_admin, super_admin]
type: explanation
status: stable
last_reviewed: 2026-12-01
---

# 用户手册

按任务或角色进入对应章节；通用界面按钮不再展开，文档聚焦核心概念、非显性交互、业务规则与格式约束。

## 按任务进入

<span id="开始" aria-hidden="true"></span>
<span id="数据与项目" aria-hidden="true"></span>
<span id="标注" aria-hidden="true"></span>
<span id="审核与导出" aria-hidden="true"></span>

<div class="doc-card-grid cols-3">
  <DocLinkCard title="快速开始" desc="角色区分、开工清单规则、核心快捷键与提交去向" href="/user-guide/getting-started" />
  <DocLinkCard title="导入数据" desc="托管上传、原地引用边界、去重与格式约束" href="/user-guide/datasets/import-images" />
  <DocLinkCard title="创建与分配项目" desc="建项目、关联数据集、AI 预标、批次切分与导出依赖链" href="/user-guide/workflows/new-project-end-to-end" />
  <DocLinkCard title="使用 AI 辅助" desc="5 类 AI 入口选择、候选审阅快捷键与失败恢复" href="/user-guide/ai/" />
  <DocLinkCard title="审核标注" desc="审核权限、退回枚举、批次驳回与分段边界对账" href="/user-guide/review/" />
  <DocLinkCard title="导出结果" desc="各模态导出格式、目录树、回源脚本与资源上限" href="/user-guide/reference/export-formats" />
</div>

## 数据集与存储

<div class="doc-card-grid cols-3">
  <DocLinkCard title="数据集与存储总览" desc="托管原件、原地引用、内容身份与存储治理边界" href="/user-guide/datasets/" />
  <DocLinkCard title="数据来源与增量同步" desc="外部目录、连接器同步规则与备用来源切换" href="/user-guide/datasets/sources" />
  <DocLinkCard title="数据集工作台与视图" desc="样本可用性状态、动态视图与冻结训练版本" href="/user-guide/datasets/workbench" />
  <DocLinkCard title="存储位置与连接器" desc="连接器、受控存储位置、九用途映射与站点 Agent" href="/user-guide/datasets/storage-connections" />
</div>

## 在线学习

<div class="doc-card-grid cols-3">
  <DocLinkCard title="在线学习总览" desc="训练数据版本、实验、候选模型与默认预标的闭环关系" href="/user-guide/online-learning/" />
  <DocLinkCard title="完成第一轮与第二轮" desc="两轮闭环的前提条件、核验与回流顺序" href="/user-guide/online-learning/quick-start" />
  <DocLinkCard title="自动训练策略" desc="审核变化门槛、冷却时间与自动触发边界" href="/user-guide/online-learning/automation" />
</div>

## 按角色定位

<div class="doc-card-grid cols-3">
  <DocLinkCard title="标注员" desc="工作台快捷键、各模态工具交互与离线队列" href="/user-guide/getting-started" />
  <DocLinkCard title="数据管理员 / 项目管理员" desc="数据集与来源、项目模板、批次规则与 AI 预标" href="/user-guide/projects/" />
  <DocLinkCard title="审核员 / 质检员" desc="单题退回、批次审核与导出权限边界" href="/user-guide/review/" />
  <DocLinkCard title="超级管理员" desc="账号权限、存储治理、模型服务注册与审计监控" href="/user-guide/superadmin/" />
  <DocLinkCard title="观察者 Viewer" desc="只读权限边界与升级路径" href="/user-guide/concepts" />
</div>

## 速查入口

- [平台概念与术语](./concepts)：核心对象关系、角色权限、作业类型与状态机。
- [工作台概览与快捷键](./workbench/)：完整快捷键表与画布约定。
- [设置页](./reference/settings)：账号安全、API 密钥范围、通知静音与系统级覆盖规则。
- [常见问题 FAQ](./faq)：高频排障与易踩坑点。
