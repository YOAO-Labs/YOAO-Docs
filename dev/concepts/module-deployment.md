---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2027-01-01
---

# 核心模块边界与按需部署

后端采用**模块化单体 + 核心独立模块**架构（见 [ADR-0211](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0211-core-cross-language-modules-and-monolith-simplification.md)）。普通业务域不再按全量解耦或跨语言替换目标拆分，直接留在 Python 单体（`apps/api`）内演进；只为具备明确跨语言优化潜力、算力隔离或安全隔离价值的少数核心模块保留独立进程边界与版本化契约。

部署命令见[运维手册](/ops/deploy/docker-compose#module-process-selection)，升级顺序见[升级指南](/ops/upgrade-guide)。

## 模块边界划分

| 类别 | 模块 / 目录 | 定位与保留理由 |
| :--- | :--- | :--- |
| **单体业务域** | `apps/api`（Identity、Workspace、Labeling、Notifications、Jobs、Audit、Assets Catalog、Learning、Insights） | 以数据库事务和业务编排为主，无跨语言重写收益。通过 `application/` 与 `services/` 保持代码分层与单向依赖，按波次清理历史 `yoao_*_v1` JSONB 协议层，回归直接 SQLAlchemy 访问。 |
| **核心独立模块（具跨语言优化或隔离潜力）** | `apps/media-probe`、`apps/media`、`apps/mask-store`、`apps/storage-gateway`、`apps/inference`、`apps/training-executor`、`apps/storage-agent`、`native/crates/{yoao-os,yoao-host,yoao-native-py}` | 覆盖 FFprobe 流式探测、FFmpeg 视频派生与图像金字塔、内容寻址 RLE 掩码字节、外部 S3/SFTP 连接器凭据与 I/O、推理路由与 GPU 仲裁、拉取式 GPU 训练执行、出站只读站点 Agent，以及 Rust 跨平台 OS 隔离原语与桌面/本机监督器。保留版本化契约与独立运行边界。 |

## 部署形态：进程清单 {#deployment-convergence}

- **本机无 Docker 开发（默认）**：`pnpm setup` 与 `pnpm dev:up` 通过 `yoao-host.py` 在宿主机直接托管 API、8 类 Celery worker 与 Beat（配合本机 PostgreSQL、Redis 与 RustFS/S3）。
- **Compose 开发 / 标准生产**：`docker-compose.yml` 启动 PostgreSQL、Redis、RustFS、Mailpit、8 类 Celery worker 与 Beat；叠加 `docker-compose.prod.yml` 将 API 与 Web 迁入容器并移除 Mailpit。见[开发冷启动](/ops/deploy/development#development-cold-start)与[生产冷启动](/ops/deploy/docker-compose#compose-cold-start)。
- **LAN 生产**：只用 `docker-compose.lan-prod.yml`（项目名 `yoao-production`）；PostgreSQL 与对象存储位于栈外，`migrate` 一次性运行。见 [LAN 冷启动](/ops/deploy/lan-production#lan-cold-start)。
- **个人桌面版**：`apps/desktop`（Electron）+ `native/crates/yoao-host` 以 `YOAO_EDITION=personal` 启动自包含单机栈，经 `app/assembly/` 裁剪团队专属路由与 Beat 任务（见 [ADR-0222](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0222-personal-runtime-dependencies.md)）。
- **独立工作树**：`pnpm dev:worktree` 隔离数据库、Redis、十个桶和运行凭据，按需启动 API、Web 和 worker。见[工作树环境](../how-to/worktree-environments)。

以所选环境文件、Compose 文件和 profile 运行 `docker compose ... config --services` 核对服务键，不用历史盘点数字或容器名判断当前装配。

### 按需启用的核心与运维进程

仓库根目录仅保留 `docker-compose.yml`、`docker-compose.prod.yml` 与 `docker-compose.lan-prod.yml` 三个主入口，以下可选模块与运维叠加文件统一位于 `infra/compose/`（叠加主文件直接生效，单独调用时从仓库根目录传入 `--project-directory .`）：

- **推理控制与插件部署**：`infra/compose/docker-compose.inference.yml` 提供 `inference` 控制面（合并 Registry、探测、健康观察、路由、执行与 GPU 仲裁）；`infra/compose/docker-compose.plugin-deployer.yml` 配合宿主机非 root 插件部署器接入推理插件（统一走插件安装或直连注册，不再使用 `registry_ingress` 环境变量同步，见 [ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md)）。见 [Inference 运行配置](/api/guides/inference-runtime#inference-compose)与[GPU 节点部署](/ops/deploy/docker-compose#_8-5-gpu-节点部署)。
- **训练执行器**：独立 `apps/training-executor`（及 `infra/systemd/yoao-training-executor@.service.in`）通过内部 HTTP 拉取任务，使用 OS 文件锁独占 GPU，不读取数据库或 broker。见[受控训练执行器](/ops/deploy/docker-compose#_8-5-受控训练执行器-training-executor)。
- **媒体派生与探测**：`infra/compose/docker-compose.assets-media.yml` 提供 `assets-media-control`、`assets-media-worker` 与 `assets-images-worker`；`infra/compose/docker-compose.modules.yml` 的 `media-probe` 不接触数据库或对象存储。见[媒体部署](/api/guides/assets-media#部署与范围)与[独立素材探测](/api/guides/media-probe)。
- **掩码字节与回收**：`infra/compose/docker-compose.assets-mask-content.yml` 的 `assets-mask-content` 与 `assets-mask-cleanup` 隔离 RLE 字节读写；`infra/compose/docker-compose.labeling-mask-gc.yml` 的 `mask-gc` profile 只供手动历史回收。见 [Mask 字节接口](/api/guides/mask-content)。
- **外部来源与导入**：`infra/compose/docker-compose.assets-source.yml` 的 `assets-source` 持有连接器密钥与物理 I/O；`infra/compose/docker-compose.assets-import.yml` 推进持久导入；`infra/compose/docker-compose.assets-cleanup.yml` 按已保存目标回收派生对象。见[素材来源与独立核验](/api/guides/assets-source)。
- **站点 Agent**：[只读站点 Agent](/ops/deploy/site-agents)只发起出站 HTTPS，不是平台 Compose 服务。
- **独立运维隔离与紧凑配置**：可选启用 `infra/compose/docker-compose.identity.yml`、`docker-compose.notifications-publisher.yml`、`docker-compose.audit.yml`（一次性分区维护）、`docker-compose.compact.yml`（紧凑并发）与 `docker-compose.hostvols.yml`（宿主机绑定卷）。

## 插件与 SDK

核心业务留在单体内演进，扩展能力通过版本化扩展点接入（推理、训练器、格式适配器、主题；组织与个人通知通道已收归平台内置出站集成，见 [ADR-0217](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0217-notification-channel-managed-deploy-and-personal-channels.md)）。平台负责验证结果、权限与提交；需要数据库原子性的业务写操作留在单体调用方事务中。

### API SDK 与插件 SDK {#api-sdk-and-plugin-sdk}

`yoao-sdk` 与 `yoao` 面向平台 API 调用者和插件管理员，`yoao-plugin-sdk`、`yoao-plugin`、`@yoao/plugin-sdk` 与 `yoao-plugin-js` 面向插件作者。三套 SDK 源码均维护于 [YOAO](https://github.com/YOAO-Labs/YOAO) 主仓 `packages/` 目录并按独立包序列发布；官方插件源码归 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins)。

### 公开第一方制品与独立消费 {#plugin-candidate-artifacts}

用独立确认的 SHA-256 核验 manifest 和制品，再按[本地开发教程](/dev/tutorials/local-dev)或[快速开发推理插件](/plugins/sdk/inference-quickstart)安装。第一方 wheel 不包含第三方 wheelhouse、模型权重或 OCI 镜像。[受控资产准备](/ops/deploy/docker-compose#_8-5-受控训练执行器-training-executor)由部署管理员负责。

### 通用推理插件准入与限定验收 {#inference-plugin-admission}

已有 HTTP 服务走[直连](/plugins/protocols/http-from-scratch#direct-registration)，平台管理的插件走[安装](/plugins/manage/inference-install)。安装、服务池启用、项目绑定、模型发布和物理设备资格分别验证；健康探测不证明 GPU、真实权重或业务预测通过。

## 核心模块的跨语言演进门槛

仅适用于上述保留独立边界的核心模块（不适用于普通单体业务域）：

1. 公开操作与流式载荷使用语言无关契约（OpenAPI / JSON Schema / NDJSON），不传递 ORM、会话或框架对象。
2. 独立进程持独立制品、配置、凭据与就绪检查，不继承主 API 的数据库管理权限。
3. 替换实现语言前，以契约一致性测试和真实消费者验证并发、重试、取消与回退语义。
