---
title: 安装与运行管理
description: YOAO 全角色插件市场、宿主机多节点容器部署器、安全档位、yoao plugins CLI 与收据迁移指南
audience: [super_admin, project_admin]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 安装与运行管理

YOAO 对所有扩展点强制执行「发现不等于资格」：管理员显式注册不可变制品（`@sha256:...`）、绑定资源配额并提交资格核验或资产测量结果，平台才会开放接流或调度训练。

<div class="doc-card-grid">
  <DocLinkCard title="安装推理插件" desc="yoao plugins install / qualify / approve-assets / upgrade 全流程" href="/plugins/manage/inference-install" />
  <DocLinkCard title="训练器插件自动核验" desc="执行器动态发现、试训核验与 /api/v1/admin/trainer-plugins 生命周期管理" href="/plugins/manage/trainer-install" />
  <DocLinkCard title="历史清单与收据迁移" desc="alembic plugin_capabilities_inventory 与 yoao plugins migrate-state" href="/plugins/manage/legacy-migration" />
</div>

## 全角色插件市场与权限分层（`/plugins`）

平台一级导航提供全角色可见的**插件市场**（`/plugins`），按职责拆分为三层权限，并对非超管角色在服务端彻底剥离内网地址、凭据与容器标识：

| 角色 | 允许操作 | 关键接口 |
| --- | --- | --- |
| 所有登录角色 | 浏览官方与已导入自定义目录、打开右侧两标签抽屉（「概览」/「配置」）阅读双语 `README` / `INSTALL`、启用个人声明式主题、在「我的接收与订阅」绑定与验证内置通知渠道 | `GET /api/v1/plugins/catalog`、`GET /api/v1/plugins/catalog-status`、`POST /api/v1/plugins/inspect-url` |
| `project_admin` | 查看脱敏的「已部署实例」视图、查询本人可管理的兼容项目以启用已就绪推理服务，并启动超级管理员已部署且核验通过的插件实例。推理容器启动前校验当前模型资产清单审批记录（`decision.descriptor.asset_manifest_sha256` 与 `approved=true`）及已核验的部署器绑定。仅能查看本人发起的容器启动进度，不能停用、移除实例或修改安全配置。 | `GET /api/v1/plugins/instances`、`GET /api/v1/plugins/manageable-projects`、`POST /api/v1/plugins/instances/{extension_point}/{instance_id}/start` |
| `super_admin` | 远端同步官方目录（默认 `YOAO-Labs/YOAO-Plugins`）、维护平台持久化自定义目录、插件与内置通知渠道治理、单步连接与原地更新直连凭据、受控宿主机部署与单次确认异步移除 | `POST /api/v1/plugins/catalog/sync`、`/api/v1/plugins/custom-catalog`、`/api/v1/admin/plugin-deployments/*`、`POST /api/v1/admin/ml-integrations/plugins/installations/{id}/remove`、`GET /api/v1/settings/plugins` |

- **右侧两标签详情抽屉与精简目录头部**：点击任意插件卡片在当前目录打开右侧抽屉，仅保留「概览」（`pTab=overview`）与「配置」（`pTab=configure`，历史 `pTab=setup` / `readme` / `subscribe` 链接自动归一）两个标签；抽屉顶部突出下一步主操作，技术摘要、修订与文件清单默认折叠，按 `Escape` 关闭并恢复触发卡片焦点。目录头部已移除角色徽章与门禁计数干扰，保留搜索、分类筛选、深链与来源项目返回导航（`project_id` / `return_to`）。
- **平台持久化自定义目录与远端同步**：`POST /api/v1/plugins/catalog/sync` 按 `PLUGIN_OFFICIAL_CATALOG_REPO` / `PLUGIN_OFFICIAL_CATALOG_REF` 动态发现四类扩展插件（未配置 `PLUGIN_CATALOG_GITHUB_TOKEN` 时改走 Git Smart HTTP 解析提交并直接下载 `codeload.github.com` 归档包在内存中索引，避开 GitHub REST API 限流），离线校验 `manifest.json`（`yoao-extension-manifest/v1`）、主题对比度与声明式图标（严格限制 <= 64 KiB、PNG/WebP 魔数与结构、禁 DTD 的 SVG XML 白名单清洗，不按目录 `icon.*` 猜测），将清洗后的图标写入 PostgreSQL 内容寻址托管表（`GET /api/v1/plugins/icons/{sha256}.{ext}`，返回不可变缓存与沙箱 CSP 头），校验新引用可读后再原子切换 `PLUGIN_CATALOG_CACHE_DIR` 快照。第三方 Git 或清单 URL 经 `POST /api/v1/plugins/inspect-url` 预检并托管图标后写入平台自定义目录（跨浏览器共享，仅入目录不直接启动服务）；纯包/离线安装可通过 `POST /api/v1/admin/plugins/icons` 或包内文件提取绑定制品身份的 `icon_url`，安装记录与个人主题偏好均保留各自制品对应的 `icon_url`，不会因后续目录升级漂移。旧版浏览器本地目录迁移横幅与迁移入口已移除（不会自动上传或清除用户浏览器本地数据）。
- **统一插件接入与版本可用性契约（`YOAO_EDITION`）**：团队版与个人版均统一通过插件市场安装或直连推理服务，API 启动不再通过环境变量自动同步推理地址，旧 `registry_ingress` 端点已移除。`YOAO_EDITION` 默认为 `team`，推理服务就绪后须为指定兼容项目显式启用，新项目不自动继承；设为 `personal` 时，已获准且活跃的兼容推理服务按需自动对新旧项目可用，不再批量写入 `project_ml_backend_pool`，单个项目内显式停用仍优先生效。
- **零插件出网白名单与统一安全档位**：平台已移除所有插件出网白名单，无需手工维护推理、通知或目录源白名单（系统设置仅保留存储连接器白名单 `CONNECTOR_HOST_ALLOWLIST`）。`GET /api/v1/settings/plugins` 仅返回当前 `PLUGIN_SECURITY_PROFILE`（`default` / `strict`）、`TRUSTED_INTERNAL_NETWORKS`（仅 `strict` 生效）与训练器/通知运行就绪态；个人内置通知渠道强制公网 HTTPS 并硬阻断私网、回环与云元数据，格式适配器采用宿主无网 stdio 子进程（`yoao-format-adapter/stdio-v1`）。

## 按扩展点选择管理路径

| 扩展点 | 安装与生命周期入口 | 说明 |
| --- | --- | --- |
| `inference`（地址直连与统一编辑） | 插件市场「连接已有服务」/ 统一编辑弹窗（`POST /api/v1/admin/ml-integrations/connect`、`PUT /api/v1/admin/ml-integrations/plugins/installations/{id}/credentials`） | 仅填 `IP:端口` 自动探测 `/health` 与 `/setup`，按结构化认证结果按需展开凭据输入；直连实例支持原地验证并更新 Bearer 凭据，暂停接流后可调整并发、显存预算与驱逐优先级；单次确认发起异步「断开」，立即停止平台派发而不停止外部进程。详见[模型服务注册](/user-guide/superadmin/ml-backend-registry) |
| `inference`（受管安装与异步卸载） | 插件市场（经非 root `plugin-deployer-runner.py`）或 `yoao plugins` CLI | `POST /api/v1/admin/plugin-deployments/resolve-target` 在单节点在线时自动选中部署目标并推荐空闲端口；支持本机 Docker 容器与无 Docker 的受管 `uv_venv`、一次性配对远端节点安装、Runner 离线包、安装后勾选兼容项目启用（部分失败仅重试项目启用不重装）、单路径样本门禁更新与自动回滚（`rollback_failed_halted`），以及单次确认异步「卸载」（超时或状态待确认时提供「继续核对」）。见[安装官方与自定义推理插件](./inference-install) |
| `trainer` | 插件市场训练器详情页（执行器试训核验）或 `POST /api/v1/admin/trainer-plugins/trials` | 在线训练执行器自动扫描本地 `yoao-trainer/v1` 包（通过心跳 `discovered_local_plugins` 上报入口、锁文件、清单与整包 `package_digest`，无需 `local-plugins.json` 或重启执行器，本地包路径无需 Docker）；选择容器镜像或节点已发现本地包即自动执行 `describe`、`validate-config` 与断网只读固定样本 `train` 试训核验，零手工粘贴能力 JSON 或上传冒烟报告，试训通过后持久化节点范围 `approved_artifact` 并在 `/claim` 与 `/previews/claim` 实时复核摘要与同步 `approved_local_plugins`（不自动启动正式训练）。支持 `/api/v1/admin/training/nodes/provision` 配置 `<node>/<GPU-UUID>` 训练节点。见[训练器插件自动核验与启用](./trainer-install) |
| `format_adapter` | 插件市场内置格式启停、官方一键启用、本地/URL 包暂存安装或 `/api/v1/admin/format-adapters` | 市场按 [11 个内置格式家族](/user-guide/reference/export-formats) 展示，超级管理员可整组启停（训练依赖的 Ultralytics YOLO 始终启用）。官方格式插件（如 [LabelMe JSON](../official/format-adapter/labelme-json)）在市场一键启用（`POST /api/v1/admin/format-adapters/official/{plugin_id}/enable`），无本地同级仓库时直接从已同步官方目录拉取固定提交源码并固化为不可变只读制品（存入 `FORMAT_ADAPTER_ARTIFACTS_DIR`，默认 `<PLUGIN_DEPLOY_OPERATIONS_DIR>/format-adapter-artifacts`，API 读写、导入导出 Worker 只读挂载）；第三方格式插件经本地上传（`POST /api/v1/admin/format-adapters/bundles/upload`）或 URL 暂存（`POST /api/v1/admin/format-adapters/bundles/stage-url`）核对权限与确认摘要后提交不可变安装（`POST /api/v1/admin/format-adapters/bundles/install`），全程由宿主以无网 `yoao-format-adapter/stdio-v1` 隔离运行（`GET /api/v1/admin/format-adapters/environment` 可查询隔离后端；官方与第三方均要求真实无网沙箱，支持 Linux `unshare`/`bwrap`、macOS Seatbelt、Windows AppContainer 或在线 Runner 容器，不可用时拒绝执行，不降级为裸进程） |
| `theme` | 插件市场自助启用或 URL 导入 | 纯声明式 `--sc-*` JSON，按账号持久化同步，参考[官方主题插件](../official/theme/) |

> **内置通知渠道**：飞书私信（`feishu_dm`）、钉钉企业通知（`dingtalk_dm`）、企业微信应用通知（`wecom_dm`）三类组织内置通道（`mode = builtin_org`）与 8 种个人公网 HTTPS 通道（`mode = builtin_personal`）均内置于 YOAO 核心，无需部署容器或运行外部插件。超级管理员在插件市场通知管理页（对应 `/api/v1/admin/notification-channels`）保存厂商应用凭据、探测连通性并启用通道（凭据由 API 从 `YOAO_MASTER_KEY` 派生子密钥加密存储，新装零配置自动初始化）；成员在同一页面完成接收地址绑定与订阅，详见[通知中心](/user-guide/reference/notifications#外部通知渠道)。

## 安全档位与权限边界（`default` 与 `strict`）

- **安全档位**：默认使用 `PLUGIN_SECURITY_PROFILE=default`，允许连接回环与 RFC1918 私网地址，同时硬拦截公网明文 HTTP、云元数据、链路本地地址与重定向绕过，直连服务可选 Bearer 令牌。仅在多租户或高隔离环境显式设置 `PLUGIN_SECURITY_PROFILE=strict`，此时内网目标必须命中 `TRUSTED_INTERNAL_NETWORKS`（CIDR/主机列表）且强制要求 Bearer 令牌。两档共用同一套执行与恢复路径。
- **管理权限区分**：用户自行启动的直连实例仅支持试跑、查看版本与解除连接，不读宿主日志、不停止外部进程、不代为升级，也不会被自动接管为 SSH 托管；平台本机或在已配对远端节点安装的受管实例在核对安装身份后支持日志查看、重启、权重准备、更新、回滚与卸载（远端主机经 `/api/v1/admin/remote-nodes/*` 配对一次即可复用节点专属受限 Ed25519 密钥，无需在日常操作中反复输入 SSH 密码或私钥；主机指纹漂移立即熔断，解除配对立即失效）。

## 受控宿主机与多节点插件部署器

超级管理员从「插件市场 → 部署器」（`/plugins/deployers`）集中管理执行安装或构建的主机（含在线、待处理、离线与已吊销状态筛选）。只有需要在其他机器上通过 SSH 执行操作时，才需另到「智能与模型 → 远端节点」（`/remote-nodes`）核对目标机指纹并管理 SSH 配对与待清理命令（`GET /api/v1/admin/remote-nodes/{node_id}/cleanup-command`）。SSH 配对成功不代表执行部署的主机已经在线；个人桌面版在插件市场与训练队列中会提示系统休眠或退出对运行中远端任务的影响。

1. 在「部署器」配对新主机（`POST /api/v1/admin/plugin-deployments/nodes/pair`），按页面说明在该主机安装凭据并启动 Runner。复制并妥善保存一次性凭据，关闭后不能再次查看。
2. 等待新心跳，核对主机名与可用能力。重名时先查看已有主机。仅在需要替换凭据时执行轮换（`mode: "rotate"`），旧凭据会立即失效；停用主机时调用 `POST /api/v1/admin/plugin-deployments/nodes/{node_id}/revoke` 吊销凭据。
3. 返回原配置。浏览器保留原标签页，桌面版使用管理页的返回按钮。只有一个合格目标时自动选中。原目标失效后保留原选择并暂停提交，不会改用其他主机，请恢复连接或另选主机。

「部署任务」（`/plugins/deployers?tab=jobs`）通过 `GET /api/v1/admin/plugin-deployments/jobs` 按节点、插件、状态与待核查条件分页筛选全部记录。插件详情列出最近 3 条相关任务。确认已核查的中断任务走 `POST /jobs/{job_id}/acknowledge`，删除单条终态记录走 `DELETE /jobs/{job_id}`，批量清理仅删除当前页选中的已结束记录（`POST /jobs/prune`），不会停止服务。待核查任务请根据提示检查主机或直接进入相应实例处理。

插件市场不要求填写平台密钥。API 不挂载 Docker Socket，普通 Worker 不能领取部署任务。要在插件市场执行推理、训练器或第三方格式适配器隔离的本机/远程安装、离线包导出与更新回滚，须运行非 root 独立执行器 `scripts/ops/plugin-deployer-runner.py`（初始化器 `scripts/ops/yoao_host.py` 与 `infra/compose/docker-compose.plugin-deployer.yml` 统一完成配置）：

- **本地队列与收据**：本地队列模式与同机 API 共享 `PLUGIN_DEPLOY_OPERATIONS_DIR`（默认 `<YOAO_DATA_DIR>/control/plugin-deployer/`）。安装收据默认保存在部署器所在节点的 `<YOAO_DATA_DIR>/plugins/state/`，不在官方目录缓存 `<YOAO_CACHE_DIR>/plugin-catalog/` 中。裸机 Host 通过 `YOAO_RUNTIME_CONFIG` 指定数据与缓存目录，支持受监督子进程和 systemd 用户服务。详见[各节点文件位置](/ops/deploy/ml-backend-maintenance#artifact-paths)。
- **远程多节点模式（`--transport http`）与一次性配对远端节点**：常驻远程 GPU 节点可通过 `--transport http` 汇报 `docker_available`、`uv_available`、`execution_modes`、目标机平台信息（`os`/`arch`/`python_version`）及已占用端口；无常驻 Runner 的远端主机经 `/api/v1/admin/remote-nodes/*` 完成一次性指纹核验与受限公钥配对后，即可复用该节点部署与管理容器或 `uv_venv` 插件，并在直连对象存储不可达时自动建立随机临时端口的受限反向隧道。
- **目标机制品矩阵与引用计数权重缓存**：本机、SSH、离线导出与更新共用同一目标机解析器，按目标机的系统、架构、设备与 Python 版本匹配官方目录矩阵（不支持直接提示，不要求填写源码路径）；`PluginArtifactCache` 负责空间预检、断点续传、SHA-256 原子入缓存、跨兼容版本复用权重、许可/授权范围校验及按引用计数安全清理。
- **按需下载**：安装带权重清单的独立 uv 服务后，在[实例详情中确认许可并选择模型](./inference-install#model-weights)。缓存命中不代表已获授权。
- **启动中断**：若无法确认远端启动或清理结果，部署器保留原作业供核查。先核对目标实例，再选择[恢复启用或清理](./inference-install#instance-recovery)。查看日志不会解除核查。

## 安装工具环境准备

平台安装器由 Core 仓库 SDK 提供（`yoao-sdk[plugins]`），可直接从 PyPI 安装（`pip install 'yoao-sdk[plugins]'`）或从本地可信 wheelhouse 离线安装，不依赖于插件作者使用的 `yoao-plugin-sdk`，也不需要安装 FastAPI、PyTorch 或模型框架。详细 CLI 参数参考见 [CLI 参考（yoao plugins）](/sdk/cli#yoao-plugins)。
