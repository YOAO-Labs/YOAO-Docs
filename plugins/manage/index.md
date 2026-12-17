---
title: 安装与运行管理
description: YOAO 全角色插件市场、宿主机多节点容器部署器、出网白名单、yoao plugins CLI 与收据迁移指南
audience: [super_admin, project_admin]
type: how-to
status: stable
last_reviewed: 2026-12-17
---

# 安装与运行管理

YOAO 对所有扩展点强制执行「发现不等于资格」：管理员显式注册不可变制品（`@sha256:...`）、绑定资源配额并提交资格核验或资产测量结果，平台才会开放接流或调度训练。

<div class="doc-card-grid">
  <DocLinkCard title="安装推理插件" desc="yoao plugins install / qualify / approve-assets / upgrade 全流程" href="/plugins/manage/inference-install" />
  <DocLinkCard title="注册训练器插件" desc="yoao plugins trainer 与 /api/v1/admin/trainer-plugins 生命周期管理" href="/plugins/manage/trainer-install" />
  <DocLinkCard title="历史清单与收据迁移" desc="alembic plugin_capabilities_inventory 与 yoao plugins migrate-state" href="/plugins/manage/legacy-migration" />
</div>

## 全角色插件市场与权限分层（`/plugins`）

平台一级导航提供全角色可见的**插件市场**（`/plugins`），按职责拆分为三层权限，并对非超管角色在服务端彻底剥离内网地址、凭据与容器标识：

| 角色 | 允许操作 | 关键接口 |
| --- | --- | --- |
| 所有登录角色 | 浏览官方与已导入第三方目录、阅读双语 `README` / `INSTALL`、启用个人声明式主题、在「我的接收与订阅」绑定与验证外部通知渠道 | `GET /api/v1/plugins/catalog`、`GET /api/v1/plugins/catalog-status`、`POST /api/v1/plugins/inspect-url` |
| `project_admin` | 查看脱敏的「已部署实例」视图，仅可启动超级管理员已部署并核验通过的插件实例（无停用、退役或安全配置权） | `GET /api/v1/plugins/instances`、`POST /api/v1/plugins/instances/{extension_point}/{instance_id}/start` |
| `super_admin` | 远端同步官方目录（默认 `YOAO-Labs/YOAO-Plugins`）、四域后端实例治理、受控镜像构建、宿主机多节点容器部署与 8 组出网白名单管理 | `POST /api/v1/plugins/catalog/sync`、`/api/v1/admin/plugin-deployments/*`、`GET/PUT/DELETE /api/v1/settings/plugins` |

- **远端目录同步与第三方预检**：`POST /api/v1/plugins/catalog/sync` 按 `PLUGIN_OFFICIAL_CATALOG_REPO` / `PLUGIN_OFFICIAL_CATALOG_REF` 动态发现五类扩展插件，离线校验清单、主题对比度与图标安全边界，锁定精确提交 SHA 与整包 SHA-256 并原子写入 `PLUGIN_CATALOG_CACHE_DIR`。第三方 Git 或清单 URL 经 `POST /api/v1/plugins/inspect-url` 预检后加入目录，仅入目录不直接启动服务。
- **插件出网白名单**：在「系统设置 → 高级设置」或 `GET/PUT/DELETE /api/v1/settings/plugins` 集中覆写 8 组出网白名单（直连推理私网/回环、格式适配器私网/明文 HTTP、组织通知渠道私网/明文 HTTP、个人自定义 Webhook 公网域名 `PERSONAL_NOTIFICATION_EGRESS_HOST_ALLOWLIST` 及第三方目录源 `PLUGIN_CATALOG_SOURCE_HOST_ALLOWLIST`），数据库覆写优先、环境变量回退，保留链路本地与保留网段 SSRF 硬拦截。

## 按扩展点选择管理路径

| 扩展点 | 安装与生命周期入口 | 说明 |
| --- | --- | --- |
| `inference`（容器安装） | 插件市场（经宿主机 `plugin-deployer-runner.py`）或 `yoao plugins prepare/install/approve-assets/disable/restart/upgrade` | 平台 API 不挂载 Docker Socket；支持多节点部署、标签解析 `@sha256` 摘要、受控镜像构建与单实例服务池自动启用，见[安装官方与自定义推理插件](./inference-install) |
| `inference`（直连 HTTP） | 插件市场或 `yoao plugins register-direct` | 适用于外部已有 HTTP 服务，实例详情页与「部署与启动」统一展示 5 项推理就绪检查（容器连通、权重审批、显存自动调度、服务池路由、临时推理桶版本控制）及白话显存调度状态（`observe` 仅监控 / `enforce` 自动调度），并与[模型服务注册](/user-guide/superadmin/ml-backend-registry)联动；旧 `/model-market?tab=runtime` 自动跳转至 `/plugins?tab=governance`，`/model-market?tab=registry&registry_view=plugins` 自动跳转至 `/plugins?tab=governance&ext=inference` |
| `trainer` | 插件市场自动容器接入 / Web 结构化登记，或 `yoao plugins trainer {register,qualify,enable,disable,retire}` | 同 `framework_id` 仅允许单个活跃插件，见[注册与启用训练器插件](./trainer-install) |
| `notification_channel` | 插件市场一键容器部署 / 端点接入 / 启用内置个人通道，或 `/api/v1/admin/notification-channels` | 组织级支持[飞书](../official/notification-channel/feishu-dm)、[钉钉](../official/notification-channel/dingtalk-dm)、[企业微信](../official/notification-channel/wecom-dm)；另内置 8 种零部署个人公网 HTTPS 通道（初始 `disabled`，由超管开启，需配置 `NOTIFICATION_CHANNEL_ENCRYPTION_KEY`） |
| `format_adapter` | 插件市场内置格式启停、接入外部端点或 `/api/v1/admin/format-adapters` | 平台内置全部 22 种进程内数据格式（`source_tier=builtin`，默认启用，超管可停用未受核心依赖的格式；受在线学习 `training:ultralytics-yolo` 依赖的 YOLO 检测/分割不可停用），外部格式适配器登记解析与导出 HTTP 端点、Bearer 密钥与支持媒体类型，参考[LabelMe JSON 插件](../official/format-adapter/labelme-json) |
| `theme` | 插件市场自助启用或 URL 导入 | 纯声明式 `--sc-*` JSON，按账号持久化同步，参考[官方主题插件](../official/theme/) |

## 受控宿主机与多节点插件部署器

API 永不挂载 Docker Socket。要在插件市场执行推理、训练器或通知渠道的容器部署、启停退役及受控镜像构建，须在目标宿主机运行独立执行器 `scripts/ops/plugin-deployer-runner.py`：

- **本地队列模式（`--transport local`）**：与同机 API 共享 `PLUGIN_DEPLOY_OPERATIONS_DIR` 指定的 `0700` 私有目录。
- **远程多节点模式（`--transport http`）**：无需共享目录或完整 `apps/api`，远程 GPU 节点仅需 Docker 与 `yoao` SDK，可用 `scripts/ops/bootstrap-remote-deployer.sh` 引导；Runner 通过 `/api/v1/admin/plugin-deployments/runners/{heartbeat,claim,jobs/{job_id}/progress}` 按节点隔离领取任务并回传实时流式日志与本机已占用端口、私仓信任列表及缓存镜像清单。
- **部署闭环能力**：支持 `POST /api/v1/admin/plugin-deployments/resolve-image` 将 `repo:tag` 解析为不可变 `@sha256` 摘要与镜像清单标签、`POST .../nodes/{deployment}/{check,onboard}` 自检节点配置并一键放行私网白名单、受控镜像构建（`build_plugin_image`，需显式配置 `--allowed-build-roots` / `--allowed-git-hosts` / `--build-push-registries`），以及任务记录单条删除或批量清理（`DELETE .../jobs/{job_id}`、`POST .../jobs/prune`，运行中与 `requires_inspection` 任务禁止删除）。部署失败时 Runner 自动清理未激活容器并撤销平台预留释放端口。

## 安装工具环境准备

平台安装器由 Core 仓库 SDK 提供（`yoao-sdk[plugins]`），不依赖于插件作者使用的 `yoao-plugin-sdk`，也不需要安装 FastAPI、PyTorch 或模型框架。详细 CLI 参数参考见 [CLI 参考（yoao plugins）](/sdk/cli#yoao-plugins)。
