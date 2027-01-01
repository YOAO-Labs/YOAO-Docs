---
title: 插件生态
description: YOAO 官方插件、安装与运行管理、Plugin-SDK 多语言开发工具及扩展协议规范
pageClass: docs-hub-page
aside: false
audience: [super_admin, project_admin, dev]
type: explanation
status: stable
last_reviewed: 2027-01-01
---

# 插件生态

YOAO 将核心平台与插件 SDK 源码维护在主仓中，将官方插件实现拆分至独立插件仓库，通过标准化清单（`yoao-extension-manifest/v1`）、四个扩展点协议与独立 SDK 分发包解耦协作。

<div class="doc-card-grid">
  <DocLinkCard title="官方插件目录" desc="6 个推理后端、2 个训练器、LabelMe 格式适配器与 4 款双模主题" href="/plugins/official/" />
  <DocLinkCard title="安装与运行管理" desc="插件市场分级治理、宿主机多节点部署器、yoao plugins CLI 与安全档位" href="/plugins/manage/" />
  <DocLinkCard title="Plugin-SDK（开发套件）" desc="Python 与 JS/TS 双端 SDK、脚手架、检查工具与 OCI 打包" href="/plugins/sdk/" />
  <DocLinkCard title="扩展协议规范" desc="清单 Schema、Inference v2、Trainer v1 与格式/主题协议规范" href="/plugins/protocols/" />
</div>

<span id="三仓库职责边界" aria-hidden="true"></span>

## 仓库与分发边界

| 边界 | 定位 | 核心产出 | 文档入口 |
| --- | --- | --- | --- |
| [YOAO](https://github.com/YOAO-Labs/YOAO) | 标注平台主仓（含共享契约与 SDK 源码） | 平台 API/Web、全角色插件市场（`/plugins`）、集中部署器与任务页（`/plugins/deployers`）、远端节点页（`/remote-nodes`）、内置组织/个人通知渠道、`yoao` CLI、`packages/plugin-sdk-{python,js}` 与受控调度器 | [安装与管理](/plugins/manage/) · [核心开发](/dev/) |
| [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins) | 官方插件仓库 | 13 个官方插件实现（6 个推理与 2 个训练器全量支持 `uv_venv` 源码快照与容器目标）、预训练清单、双语 `README`/`INSTALL` 文档与独立 Dockerfile | [官方插件目录](/plugins/official/) |
| Plugin-SDK 分发包 | 独立发布的插件作者开发套件 | `yoao-plugin-sdk`（PyPI，Python，`YOAO/packages/plugin-sdk-python`）、`@yoao/plugin-sdk`（npm，JS/TS，`YOAO/packages/plugin-sdk-js`）与 CLI 验证工具 | [Plugin-SDK](/plugins/sdk/) |

## 四大扩展点与协议

| 扩展点 | 协议标识 | 运行方式 | 安装与治理入口 |
| --- | --- | --- | --- |
| `inference`（推理服务） | `yoao-inference/v2` | `container` / `uv_venv` / `direct` HTTP 服务 | [安装推理插件](/plugins/manage/inference-install) · [Inference Protocol v2](/plugins/protocols/inference-v2) |
| `trainer`（训练器） | `yoao-trainer/v1` | `training-supervisor` 拉起的断网非 root 容器或本地进程 | [注册训练器插件](/plugins/manage/trainer-install) · [Trainer Protocol v1](/plugins/protocols/trainer-v1) |
| `format_adapter`（格式适配） | `yoao-format-adapter/stdio-v1` | 宿主按作业拉起的无网隔离 stdio 沙箱（Linux `unshare`/`bwrap`、macOS Seatbelt、Windows AppContainer 或 Runner 容器，NDJSON） | [LabelMe JSON 插件](/plugins/official/format-adapter/labelme-json) · [协议规范](/plugins/protocols/notification-format-theme#格式适配器协议) |
| `theme`（声明式主题） | `yoao-theme/v1` | `--sc-*` 语义 CSS 变量包（静态 JSON） | [官方主题插件](/plugins/official/theme/) · [JS SDK](/plugins/sdk/javascript) · [协议规范](/plugins/protocols/notification-format-theme#声明式主题规范) |

> **说明**：外部通知渠道（组织内置飞书私信、钉钉企业通知、企业微信应用通知及 8 种个人公网 HTTPS 通道）由 YOAO 核心内置出站驱动提供，不再作为外部插件部署；成员绑定与管理员凭据配置见[通知中心](/user-guide/reference/notifications#外部通知渠道)。

## 从哪里开始

- **平台管理员部署官方或第三方插件**：先看[官方插件目录](./official/)核对模型与硬件栈，再按[安装与运行管理](./manage/)执行安装、资格检查与资产批准。
- **算法或插件开发者**：前往 [Plugin-SDK 概览](./sdk/)初始化脚手架，先跑通本地自检，再对照[扩展协议规范](./protocols/)接入平台。
- **自动化调用平台 API**：如果你需要编写脚本操作项目、任务、数据集合或触发安装命令，请前往 [Platform API SDK](/sdk/)。
