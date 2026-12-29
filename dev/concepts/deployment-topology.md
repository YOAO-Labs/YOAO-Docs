---
audience: [dev, ops]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 部署拓扑

平台的核心应用边界由 Web、API、按队列隔离的 8 类 Celery Worker / Beat、PostgreSQL、Redis 和对象存储（默认 RustFS 1.1.0）组成。推理插件与在线学习训练执行器（`training-executor`）是通过 HTTP 协议协作的独立计算服务，既可与核心应用同机部署，也可运行在独立 GPU 主机中；单机场景另提供集成 Electron 与 Rust 原生监督器的个人桌面版（YOAO Personal）。

## 部署形态与演进

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/deployment-shapes.svg"
  alt="平台从核心应用与 ML 服务同机，演进到分离 ML 主机，再由项目启用逻辑服务池并路由到多个物理实例的部署形态"
  caption="部署演进：先稳定核心边界，再按计算资源和模型路由拆分"
/>

### 同机协作

生产核心栈由 `docker-compose.yml` 叠加 `docker-compose.prod.yml` 启动；需要官方或自定义推理服务时，统一通过插件市场安装（配合宿主机非 root 部署器及 `infra/compose/docker-compose.plugin-deployer.yml`）或直连插件注册接入（见 [ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md)），不再维护仓库根静态 `docker-compose.ml*.yml` 叠加文件。

同机不等于必须同启所有模型。Grounded-SAM-2、SAM 3、Ultralytics YOLO、ONNXTools、RapidOCR 与 LibreYOLO 均按插件实例按需启停与显存预算组合。容量上限取决于媒体尺寸、模型、worker 并发和存储性能，不用固定“标注员数”判定。

### 应用与 ML 计算分离

- ML Backend 注册 URL 必须是 worker 可达的 LAN 地址或内部域名，不能填只对 ML 主机自身有效的 loopback。
- worker 签发给 ML Backend 的媒体 URL 可用 `ML_BACKEND_STORAGE_HOST=<s3-host>:9000` 切换成 ML 网络视角。该值只写 host 与端口，协议由对象存储配置决定。
- 浏览器和远程 SDK 使用另一个视角：`S3_PUBLIC_URL` 必须是客户端可达的 HTTPS 地址或同源路径。它与 `ML_BACKEND_STORAGE_HOST` 不能互相替代。

详见 [容器网络与 loopback 限制](../troubleshooting/container-networking)。

### 多模型与多副本

物理实例保存在 ML Backend registry 中，服务池把能力一致的一个或多个实例组成逻辑计算单元。项目启用的是服务池，请求进入 `MLBackendRouter` 后才会根据健康、能力指纹、熔断、权重和并发上限选出物理实例。

prompt、媒体和 pipeline 参数是推理输入，不是直接选择物理主机的路由键。协议契约见 [Inference Protocol v2](/plugins/protocols/inference-v2)，服务池语义见 [ADR 0050 — ML Backend 服务池路由](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0050-ml-backend-service-pools-and-request-routing.md)。

Kubernetes 编排目前不是既定路线；如果 Compose 和服务池已无法满足调度、容错或运维要求，应先新建 ADR 论证迁移边界。

### 核心可选运行时（Assets Source 与 Assets Media）

`apps/storage-gateway` 与 `apps/media` 是保留独立边界的核心模块，不进入默认或生产主 Compose，按需通过 `infra/compose/` 下的对应 overlay 启用（单独调用无主文件叠加时需带 `--project-directory .`）：

- **Assets Source**：负责外部连接器凭据隔离、上传、删除、ZIP/扫描与持久连接器导入。通过 `infra/compose/docker-compose.assets-source.yml` 独立启动（内部监听 8767）。API 的 `ASSETS_SOURCE_URL` 留空时走本地工作流；配置远程地址后仅调用该服务，超时或错误不回退。Source 的 Fernet key 在仅读场景可留空，创建凭据或解密已有密文时须与现有连接器 key 一致；主机 allowlist 以数据库设置为准，SFTP 可选加载只读 `known_hosts`。
- **Assets Media**：承载视频与图片派生执行（视频时间表、抽帧、分块与图片金字塔、缩略图），通过 `infra/compose/docker-compose.assets-media.yml` 按需拆出独立控制端或执行 worker，减轻主 API 与普通 Celery worker 的 FFmpeg 与内存压力。

两者的专用最小权限数据库角色仅授予对应能力，不直接读取无关业务表；完整核心模块清单见[核心模块边界与按需部署](./module-deployment)。

### 可移植宿主运行与非 root 插件部署器

除 Docker Compose 外，平台通过 `scripts/ops/yoao-host.py`、`scripts/ops/yoao_credentials.py` 与统一的 `YOAO_RUNTIME_CONFIG` 支持在无 Docker、非仓库目录、非 root 普通用户与自定义端口下运行（支持受监督子进程与 systemd 用户服务两种方式）：

- **目录与端口分离**：`YOAO_RUNTIME_CONFIG` 显式分离程序目录、持久数据目录、缓存目录与临时目录，以及监听地址、已分配端口与解释器/工具路径；改端口重启后原数据与已登记插件实例保持连续，退出仅回收本次启动且身份吻合的子进程。
- **进程权限**：仅 API 持有根密钥。默认 Worker 只读调度凭据和通知解密密钥；GPU 与 CPU 推理 Worker 只读输入通道凭据；独立 Inference 只读推理解密密钥。Beat 不接收插件凭据。非 root 部署器只读自己的部署凭据。 Compose 只挂载各自目录，API 和 Worker 均不挂载 Docker Socket。Linux Host 用 bubblewrap 和命名空间隔离同账号进程；需要控制容器的部署器属于受信任进程，不要向插件授予相同权限。
- **目标机制品矩阵与引用计数权重缓存**：本机、已配对远端节点、离线打包与更新统一按目标机 `os`/`arch`/`device`/`python_version` 解析官方目录矩阵；`PluginArtifactCache` 跨兼容版本复用权重并在卸载时按引用计数安全清理，不误删仍在用文件。
- **远端节点一次性配对与自动受限反向隧道**：无常驻 Runner 的远端主机经 `/api/v1/admin/remote-nodes/*` 一次性确认主机指纹并安装受限 Ed25519 公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`），私钥由 `YOAO_MASTER_KEY` 派生的 `node_ssh_key_wrap` 子密钥加密存储，日常部署、运维与隧道均自动复用（指纹漂移立即触发 `fingerprint_mismatch` 暂停操作，解除配对立即作废本地密钥、断开会话与授权并核验远端 `authorized_keys` 清理）。输入传输按实际运行位置自动选择：同机走本地路径；远端先从模型/容器进程探测预签名 URL，可达时直连 `direct_url` 且不建隧道；仅当直连失败且节点已配对时才自动打开随机临时端口（`0`）的受限反向隧道（单对象短时只读授权，不转发完整 API、对象存储、数据库或宿主目录），未配对的外部直连服务绝不被自动接管。

### 个人桌面版拓扑（YOAO Personal：`apps/desktop` + `native/`）

单机桌面形态以 `YOAO_EDITION=personal` + `YOAO_RUNTIME=desktop` 运行，零 Docker 依赖，由 Electron 壳层与 Rust 原生层共同编排（见 [ADR-0222](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0222-personal-runtime-dependencies.md)）：

- **Rust 原生原语与监督器（`native/crates/{yoao-os,yoao-host,yoao-native-py}`）**：`yoao-os` 提供跨平台安全根打开、进程出生身份校验、macOS Seatbelt 与 Windows AppContainer 沙箱；`yoao-host` 托管统一回环网关、内嵌运行时启动与回滚、按需导出/金字塔 worker 生命周期与 Windows 温热 Job 池。
- **自包含内嵌运行时**：macOS（`.dmg`）、Linux（AppImage）与 Windows（NSIS / 便携 ZIP）安装包随附构建校验过的 PostgreSQL 16、Valkey/Garnet、Python 运行环境、LGPL FFmpeg（macOS 使用 OpenH264 编码）与 libvips；同库保留受限后台登录角色边界，初始化时通过私有文件接口创建口令文件。
- **Electron 桥接与受控资产直读**：`apps/desktop` 通过一次性本地会话交换（`POST /api/v1/auth/local-session/exchange`）与严格 `Origin`/`Host` 校验隔离浏览器访问；受控 `yoao-asset://` 协议按动态目录授权与单次许可提供本地原件直读（配本地 COOP/COEP 与 GPU 崩溃自动回退）；另支持 D4b 远端 GPU 节点配对、休眠恢复与退出运行任务提示。

### 受控训练计算节点（Training Executor）与在线学习协同

模型训练是长耗时、高算力占用的批处理任务，与秒级响应的 ML 推理和普通 Celery 异步任务有本质区别：

- **拉取式执行器与规范资源标识**：训练使用独立的 `training-executor` 监督器（`apps/training-executor` 与 `infra/systemd/yoao-training-executor@.service.in` 宿主机服务），通过 `/api/v1/admin/training/nodes/provision` 统一分配规范资源 ID（`<node>/<GPU-UUID>`、`<node>/cpu-N`、`<node>/augmentation-preview/cpu-0`），绝不以易变的槽位序号替代物理卡。
- **物理 GPU 独占锁与独立状态目录**：每个训练槽维护独立状态目录并利用 OS 文件锁（`flock`）保证物理 GPU 严格独占，每节点仅运行一个 CPU 预览进程，彻底杜绝多实验并发导致的 CUDA OOM。单卡个人/同机场景另支持训练 GPU 交接与条件推理恢复，以及基于 CoW 与 GC 租约的同机只读冻结数据集复用。
- **槽位受限凭据与 Worker 协同边界**：执行器令牌按节点、用途（`training`/`preview`）与物理设备槽位隔离签发（平台仅存校验摘要，租约签发密钥不下发），强制拦截跨槽领取与撤权令牌。同时，消费 `default`、`ml.cpu` 与 `export` 队列的 Celery Worker 需同步配置相同的训练功能开关与训练目录，驱动自动学习策略、超参搜索、逐样本评估与主动选样。
- **存储拓扑与增量同步**：训练包与产物独立存储于对象存储 `training` 桶（不可变、不设置生命周期过期），双向可达时执行器使用短期预签名 URL（`direct_url`），直连不可达的已配对远端节点自动经随机临时端口的受限训练反向隧道按冻结清单增量同步并校验归属、摘要与加载成员。

## 生产入口与端口

需要在现有主机上保留开发环境并新增独立生产业务数据时，另有[局域网生产部署](/ops/deploy/lan-production)：`docker-compose.lan-prod.yml` 使用独立 Compose 项目 `yoao-production`，Caddy 在局域网 3030/8080 终结内部 HTTPS；PostgreSQL 实例、对象存储（RustFS/S3）实例和模型服务复用，新数据库、九个桶、Redis、Worker、Beat、DuckDB 和 CA 卷独立。下面的 8088 拓扑仍适用于整栈生产覆盖文件，两个入口不要叠加使用。

<ExcalidrawDiagram
  src="/diagrams/shared/deployment/production-network-boundaries.svg"
  alt="生产环境在反向代理与容器同机时通过回环 8088 进入 web，异机时通过容器主机内网 IP 的 8088 进入 web，公网都只暴露 443"
  caption="生产网络边界：同机用回环，异机只绑定内网网卡"
/>

`docker-compose.prod.yml` 不直接提供 443；443 由宿主或独立边缘主机上的 nginx / Caddy 终结 TLS。外层反代通常只需转发到 web 容器的 8088，web 容器内的 Nginx 再把 `/api/` 和 `/ws/` 转给 `api:8000`。

| 边界 / 服务                | 当前端口语义                                     | 生产暴露策略                                                                                |
| -------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| 外层反向代理               | HTTPS 443                                        | 唯一公网入口                                                                                |
| web                        | `${PROXY_BIND_HOST:-127.0.0.1}:8088` → 容器 80   | 反代同机绑回环；异机只绑容器主机内网 IP                                                     |
| API                        | `${PROXY_BIND_HOST:-127.0.0.1}:8080` → 容器 8000 | 仅回环 / 内网，不作为公网 SDK 入口                                                          |
| PostgreSQL / Redis / RustFS | Compose 内网 5432 / 6379 / 9000                  | prod 叠加文件用 `!reset []` 移除宿主端口                                                    |
| 可选 ML 推理插件           | 宿主机部署器 `18100–18120` 或外部直连端口        | 只允许 worker 所在可信网络访问；跨主机须配合 `YOAO_PLUGIN_TOKEN_FILE` 与 TLS / 防火墙收紧   |
| 可选 Training Executor     | 无暴露外部端口（拉取式客户端）                   | 仅出站访问 API 内部接口与对象存储预签名 URL；凭据文件通过 `0600` 权限或 secret 隔离         |
| 可选监控                   | 9090 / 3001 / 9093                               | 默认 profile 不启动；启动后只限内网 / VPN                                                   |

客户端通过 `S3_PUBLIC_URL` 获取对象的预签名 URL，不意味着要把对象存储原生 9000 端口直接公开。可以使用受 TLS 保护的同源反代路径或独立对象存储域名。详细边界见 [端口暴露与网络安全](/ops/deploy/network-security)。

## 数据卷与持久化

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/persistence-boundaries.svg"
  alt="平台将 PostgreSQL 与 MinIO 中的业务真值列为最高恢复优先级，将 DuckDB、模型权重、监控数据和无持久卷的 Redis 按可重建性分层"
  caption="持久化分层：备份数据真值，为可重建资产保留可验证的来源"
/>

- `pgdata` 是 PostgreSQL 业务真值，必须备份。数据库恢复要与 Alembic 版本和对象存储快照协调。
- RustFS 的 `/data` 来源是 `${S3_DATA_DIR:-rustfsdata}`：默认为 `rustfsdata` 命名卷，也可设为宿主绝对路径的 bind mount（请勿直接挂载旧 MinIO 数据目录）。它包含原始媒体、派生媒体、导入导出、反馈附件与审计归档等多个 bucket。
- Redis 当前**没有持久卷**。它不是业务系统真值，但丢失 broker、锁、限流和路由账本状态后，在途或排队作业不能假定自动恢复，应以 PostgreSQL 作业记录进行重试或对账。
- 模型权重与插件包由 `PluginArtifactCache` 在宿主缓存/状态目录按引用计数统一管理，可重新下载但恢复时间较长；受限或离线权重需保留已核验下载源或离线归档。
- 基础和生产 Compose 将 `${YOAO_DATA_DIR:-./data}/analytics` 绑定到容器的 `/var/lib/yoao/analytics`。LAN 使用 `duckdb` 命名卷。同步 Worker 写入 `analytics.duckdb`，API 只读。
- `prometheus_data`、`grafana_data` 和 `alertmanager_data` 分别保留可观测历史、看板配置和告警运行状态。

[宿主机卷配置](/ops/deploy/docker-compose#host-volumes)（`infra/compose/docker-compose.hostvols.yml`）中的 `DATA_ROOT` 只重定向 PostgreSQL、RustFS、Prometheus 和 Grafana 的四个命名卷，分别对应 `infra/postgres/`、`infra/rustfs/`、`infra/prometheus/` 和 `infra/grafana/`。它不改变平台的 `YOAO_DATA_DIR`。密钥、队列、插件和训练状态的实际位置见[宿主机与 SSH 文件位置](/ops/deploy/ml-backend-maintenance#artifact-paths)。

## 相关

- [运行环境形态](./runtime-environments)（同一套代码在开发与生产环境的运行差异）
- [生产部署](/ops/deploy/docker-compose)（Compose 叠加、反向代理、卷与环境变量）
- [ADR 0012 — SAM Backend 独立 GPU 服务](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0012-sam-backend-as-independent-gpu-service.md)
- [容器网络与 loopback 限制](../troubleshooting/container-networking)
