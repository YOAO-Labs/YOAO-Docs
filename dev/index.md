---
title: 开发文档
pageClass: docs-hub-page
aside: false
audience: [dev]
type: explanation
status: stable
last_reviewed: 2027-01-01
---

# 开发文档

面向贡献者和团队工程师。先跑通本地环境，再按开发任务查找操作指南、系统架构和协议参考；已有运行问题可直接进入故障排查。

## 5 分钟跑通

从[本地开发](./tutorials/local-dev)开始，按其中的依赖、环境变量、基础设施和日常启动步骤准备工作树。多工作树并行开发请阅读[多工作树隔离环境](./how-to/worktree-environments)；第一次提交代码时接着阅读[第一个贡献](./tutorials/first-contribution)；如果改的是文档，直接看[编写文档](./how-to/write-documentation)。

<div class="doc-card-grid cols-3">
  <DocLinkCard title="本地开发" desc="准备依赖、启动基础设施并运行 API、Web 和 Worker" href="/dev/tutorials/local-dev" />
  <DocLinkCard title="第一个贡献" desc="从一次小改动开始，完成验证并提交 PR" href="/dev/tutorials/first-contribution" />
  <DocLinkCard title="编写文档" desc="按页面类型组织正文、媒体、锚点和真值来源" href="/dev/how-to/write-documentation" />
</div>

## 四个主入口

<div class="doc-card-grid">
  <DocLinkCard title="新增 API 或页面" desc="从端点、页面、迁移到测试和代码生成" href="/dev/how-to/add-api-endpoint" />
  <DocLinkCard title="理解架构" desc="从模块、状态机和数据流进入系统设计" href="/dev/concepts/" />
  <DocLinkCard title="使用 SDK 与 CLI" desc="Python SDK、CLI、TUI 监控面板和 Cookbook" href="/sdk/" />
  <DocLinkCard title="排查运行时问题" desc="按症状查找容器、网络、任务和配置问题" href="/dev/troubleshooting/" />
</div>

## 我该改哪里？

| 任务                            | 入口                                                                                                                                                                                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 加一个后端 API                  | [How-to: 新增 API 端点](./how-to/add-api-endpoint) · [生成物归属](./reference/generated-artifacts)                                                                                                                                             |
| 加一个前端页面或改样式          | [How-to: 新增前端页面](./how-to/add-page) · [设计系统](./reference/design-system) · [图标约定](./reference/icon-conventions)                                                                                                                   |
| 改数据库结构                    | [How-to: Alembic 迁移](./how-to/add-migration)                                                                                                                                                                                                 |
| 写 / 调试后台任务               | [How-to: 调试 Celery](./how-to/debug-celery) · [后端基础设施](./concepts/backend-infrastructure)                                                                                                                                               |
| 理解项目、批次、任务与审核      | [项目模块](./concepts/project-module) · [批次模块](./concepts/batch-module) · [任务模块](./concepts/task-module) · [审核模块](./concepts/review-module)                                                                                        |
| 理解工作台布局、快捷键与光栅    | [工作台 Shell 架构](./concepts/workbench-shell) · [标注模块](./concepts/annotation-module) · [栅格资源协调](./concepts/raster-resource-coordination)                                                                                           |
| 理解 3D 点云与跨帧轨迹          | [Scene 与帧索引](./concepts/scene-and-frame-index) · [Scene Track 生命周期](./concepts/scene-track-lifecycle) · [点云数据模型](./reference/point-cloud-data-model)                                                                             |
| 理解派题、锁与权限边界          | [Scheduler 与派题](./concepts/scheduler-and-task-dispatch) · [Task Lock](./concepts/task-locking) · [可见性与权限](./concepts/visibility-and-permissions)                                                                                      |
| 理解状态流与横切机制            | [状态机总览](./concepts/state-machines) · [计数与派生字段](./concepts/counters-and-derived-fields) · [审计与通知](./concepts/audit-and-notifications)                                                                                          |
| 理解数据集、目录来源与存储治理  | [存储位置与用途绑定](./concepts/storage-connections) · [数据集与增量同步](./concepts/dataset-sources-and-sync) · [原件读取与保留回收](./concepts/original-access-and-retention) · [存储迁移与站点 Agent](./concepts/storage-migration-and-ops) |
| 修改批量或多阶段 AI 预标        | [预标注流水线](./concepts/prediction-pipeline) · [AI 预标注接管](./concepts/ai-preannotate-handoff) · [异步任务 API](/api/guides/async-jobs)                                                                                                   |
| 在线学习与模型训练闭环          | [在线学习与训练体系](./concepts/training-datasets) · [状态机总览](./concepts/state-machines#在线学习与训练状态机)                                                                                                                              |
| 修改视频工作台或 AI 追踪        | [视频标注工作台](./concepts/video-annotation-workbench) · [视频 AI 追踪](./concepts/video-ai-tracking) · [视频帧服务](./reference/video-frame-service)                                                                                         |
| 修改 backend 能力声明或项目启用 | [AI 模型集成](./concepts/ai-models) · [从零编写 HTTP 后端](/plugins/protocols/http-from-scratch) · [Inference Protocol v2](/plugins/protocols/inference-v2) |
| 编写或重排文档                  | [编写文档](./how-to/write-documentation) · [按需截图与录屏](./how-to/update-screenshots) · [更新 Excalidraw 图表](./how-to/update-excalidraw-diagrams)                                                                                         |
| 理解整体架构与代码归属          | [概念：架构地图](./concepts/) · [系统全景](./concepts/overview) · [仓库地图](./concepts/repository-map)                                                                                                                                        |
| 跑测试或准备版本发布            | [测试指南](./testing) · [发布流程](./release)                                                                                                                                                                                                  |
| 排查运行时问题                  | [故障排查总览](./troubleshooting/)                                                                                                                                                                                                             |
| 查协议与底层规范                | [Inference Protocol v2](/plugins/protocols/inference-v2) · [WebSocket 协议](./reference/ws-protocol) · [存储桶布局](./reference/storage-buckets) · [内部 API 端点](./reference/internal-api-endpoints) |

模型服务相关问题可先阅读[服务接入、路由与认证](./concepts/ml-backend-routing-and-auth)，再按[模型回流链路排查](./how-to/debug-model-return)定位请求、状态与代码入口。

## 跨仓库协作结构

YOAO 由主仓本体（含平台与插件 SDK 源码）、官方插件仓库和独立文档站协同维护：

| 仓库 / 目录 | 语言 | 职责 | 入口 / 核心包 |
| --- | --- | --- | --- |
| [YOAO](https://github.com/YOAO-Labs/YOAO) (`apps/api`, `apps/web`) | Python 3.11+ / TypeScript | FastAPI 核心 API、Celery 任务队列、React 前端工作台与系统控制台 | `app/main.py`, `src/main.tsx` |
| `YOAO` (`apps/desktop`, `native/`) | TypeScript / Rust | Electron 个人桌面壳层（YOAO Personal）、跨平台 OS 隔离原语与本机监督器 | `apps/desktop/src/`, `native/crates/` |
| `YOAO` (`apps/training-executor`, `apps/storage-agent`) | Python 3.11+ | 独立拉取式在线学习训练守护进程与跨网络只读站点存储 Agent | `training_executor/`, `storage_agent/` |
| `YOAO` (`packages/python-sdk`) | Python 3.10+ / 3.11+ | 共享协议包、`yoao-sdk` 平台 API SDK、`yoao` CLI 与 TUI 监控面板 | `src/yoao/` |
| `YOAO` (`packages/plugin-sdk-python`, `packages/plugin-sdk-js`) | Python >=3.10 / Node.js >=20 | 插件作者多语言 SDK 源码，独立分发为 `yoao-plugin-sdk`（PyPI）、`yoao-plugin` CLI、`@yoao/plugin-sdk`（npm）与 `yoao-plugin-js` | `packages/plugin-sdk-python/`, `packages/plugin-sdk-js/` |
| [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins) | Python / Node.js 20+ | 13 个官方插件：6 个推理后端、2 个训练器、LabelMe 格式适配器与 4 款声明式主题 | `plugins/{inference,trainer,format-adapter,theme}/` |
| [YOAO-Docs](https://github.com/YOAO-Labs/YOAO-Docs) | TypeScript / VitePress | 独立文档站与自动化校验、主仓与官方插件清单/契约同步脚本 | `.vitepress/config.ts`, `scripts/` |

## 关键参考文件

- 协作与开发准则：`/AGENTS.md`
- `apps/web` 设计系统：`/DESIGN.md`
- 本地开发与环境速查：`/DEV.md`
- 版本历史：`/CHANGELOG.md`
- 架构决策：`/docs/adr/` · [ADR 列表](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/README.md)（侧边栏）
- 文档规范：[编写文档](./how-to/write-documentation)
- 部署 / 运维：[部署与运维](/ops/)
- 面向 AI / Coding Agent：[llms.txt](https://yoao-labs.github.io/YOAO-Docs/llms.txt)（文档索引）· [llms-full.txt](https://yoao-labs.github.io/YOAO-Docs/llms-full.txt)（全文语料）· [openapi.json](../openapi.json)（API 契约）
