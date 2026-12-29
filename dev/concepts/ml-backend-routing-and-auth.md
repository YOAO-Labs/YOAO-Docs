---
audience: [dev, ops, super_admin]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 模型服务接入、路由与认证

服务在线、入口认证成功、项目启用与模型发布各自独立检查。操作入口见[ML Backend 注册表](../../user-guide/superadmin/ml-backend-registry)、[模型回流](../../user-guide/online-learning/models)与[系统设置](../../user-guide/reference/settings#ml-服务维护)。

## 服务实例、模型与服务池

| 对象 | 含义 | 影响范围 |
| :--- | :--- | :--- |
| 模型与权重 | 算法、类别与参数文件 | 推理任务与精度 |
| Backend 服务实例 | 全局注册表中的 URL、认证与健康状态 | 请求去向与携带凭据 |
| 服务池 | 能力指纹一致的实例组（注册自动建单实例池，每实例至多属一池） | 可互换承接请求的实例集合 |
| 项目启用 / 候选模型 / 当前发布 | 项目对服务池的引用、冻结训练权重与人工确认发布 | 项目可调服务与受控预标版本 |

- 访问 Token 对应服务实例（同一实例多权重、多项目共用；项目权限由平台检查）。路由 lineage 同时保存 `pool_id` 与实际 `registry_id`。只有通过安装信息校验且已激活的推理插件才能接收新请求。

## 一个推理请求如何到达 Backend

```mermaid
flowchart TD
  U["工作台或预标注任务"] --> A["平台 API / Celery：权限与项目启用"]
  A --> P["项目服务池：解析目标实例"]
  P --> C["MLBackendClient：使用选定实例的认证"]
  G["GPU 仲裁：启用时检查资源准入"] -.-> C
  C -->|HTTP 请求| B["ML Backend：验证凭据并执行模型"]
  B --> O["平台校验结果，形成标注候选"]
```

浏览器只用平台账号访问 API，由平台 API/worker 携带实例凭据调 Backend（`/setup` 能力探测、`/predict` 等业务调用）。`ML_BACKEND_ROUTER_MODE` 决定选实例策略（PostgreSQL 为路由 scope、HTTP attempt 与管理占用权威，Redis 路由仅作诊断，见 [ADR-0155](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0155-durable-inference-routing-authority.md)）：

| 模式 | 请求去向 | 约束 |
| :--- | :--- | :--- |
| `off` | `legacy_instance_id` | 单进程 semaphore + 持久执行计数与管理围栏 |
| `observe` | 仍发 `legacy_instance_id` | 记录影子选择，不阻断 |
| `enforce` | 合格 `active` 成员平滑加权轮询 | 校验项目启用、池状态、健康新鲜度、能力指纹、并发与熔断；与单进程共享 `max_concurrency` |

- 成员状态：`active`（接流）/ `draining`（`enforce` 下停新租约，等在途完成，不自动卸载 GPU）/ `disabled`。卸载、移出或删实例前须验精确停流与持久账本；受控训练模型固定至部署检查通过的确切实例，不切换他实例或基础模型。
- **派发前事务边界**：工作台与批量管线每阶段在发送远程 HTTP 前释放 Registry 锁（避免阻塞 GPU 冷启动独立健康事务）；冷启动刷新健康证据导致未开始快照过期时，在同一事务重核启用/池代际/启动身份后更新快照；发送前在 Registry 锁内绑定批准快照并标 attempt 已开始（已开始后的中断按不确定处理，不重试 HTTP）。应用 `bo0404` 前须排空或退役旧路由 scope。

### 受管派发与显存驱逐

- `BackendTransport` 对预测、交互、预热、重载、卸载施加派发上下文（`health`/`setup` 除外）：先取本地并发槽再申 GPU 许可；收到完整响应先报 `response_received`，超时/断开/取消记 `uncertain` 不减账；受管卡缺有效非 CPU 绑定在 HTTP 前返 `gpu_config_invalid`。
- **驱逐与冻结**：冷准入以新 challenge 核实驻留；预算不足先按优先级 + LRU 驱逐同资源空闲模型（须受签 `DRAIN` → 空闲证明 → 受签 `UNLOAD` → 全空证明四步成立才减账），不足再排空 busy victim。等待不自动续期；冻结标记仅由匹配终态或 challenge-bound reset 清除。详见[受管 GPU 生命周期](/plugins/protocols/inference-v2#_1-3-受管-gpu-生命周期-能力协商)与[GPU 仲裁验收](../../ops/runbooks/gpu-arbitration-acceptance)。

## 可安装插件、安全档位与受限远端通道

- **统一插件接入与移除环境同步（[ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md)）**：团队版与个人版均只允许通过插件市场受管安装或直连插件注册接入推理服务（直连时校验服务身份与插件清单，保留外部进程管理权）。API 启动不再按环境变量同步注册表，推理服务已撤下 `registry_ingress` 环境同步端点；项目可用性判断与执行路由均校验完整、已激活的插件安装记录。
- **项目可用性与版本契约（`YOAO_EDITION`）**：在默认 `YOAO_EDITION=team` 模式下，项目必须显式启用服务池（`project_ml_backend_pool.enabled=true`）才能使用该推理服务，新项目不自动继承；在 `YOAO_EDITION=personal` 模式下，项目列表、工作台、单图试跑、批量预标与模型回流统一按需计算可用性——已获准、活跃且未处于移除中的兼容服务直接对新旧项目可用，不再批量写入 `project_ml_backend_pool`，但显式项目停用（`enabled=false`）始终优先覆盖。
- **插件身份、多运行模式与统一 `uv` 源码安装**：受管推理插件同时支持容器（绑定不可变 OCI `@sha256` 摘要，支持容器跟踪镜像一键检查更新）与无 Docker 的 `uv_venv`（统一按源码快照安装、更新与离线迁移，API、部署节点与 `yoao-sdk` 校验同一源码快照，支持自定义 Git、受控目录与离线包，绑定类型化 OS 进程身份：`pid`、`pgid`、`start_ticks`、`host_boot_id`、`launch_generation`、`lockfile_sha256`），以及外部直连 HTTP 服务。统一异步移除入口（`POST /api/v1/admin/ml-integrations/plugins/installations/{id}/remove` → `202`）区分受管实例的 `uninstall` 与直连服务的 `disconnect`：一次确认后立即停止新派发（`disable` + `drain`），后台等待在途执行与 Tracker 范围精确退出并核对依赖后清理（外部直连断开不停止外部进程）；重复提交复用同一活动移除作业，超时或结果待确认时置 `uncertain` 并提供 `recheck` 复核。`disable` 在全部路由模式阻断新流，`quiesce` 须待全部在途执行与 Tracker 范围完成精确退出并返回 `safe_to_stop` 方可停机。
- **跨宿主机重启恢复与三态治理（[ADR-0180](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0180-installable-inference-plugins.md)）**：本机容器模式安装持久化 `desired_state`（`running`/`stopped`）与单调递增 `intent_revision` 区分管理员主动停止与意外断电。仅当归属部署节点（`owner_node_id`）在新的 `host_boot_id` 上确认旧容器非运行且单调时间越过旧 GPU 准入令牌的 `token_expiry_high_water` 与租约硬期限后，GPU 仲裁器才允许提交 `termination_kind = "host_reboot"` 离线终止证明并定向结清残留租约与旧 `boot_id` 的 SAM3 `tracker`/`uncertain` 作用域；同次开机内的容器崩溃或 OOM 仍拒绝自动走离线接管。缺少历史 `host_boot_id` 的存量实例需先只读预检，再由 `super_admin` 签发一次性 `legacy_host_reboot_takeover` 作业接管。
- **集中部署器、部署任务与 SSH 远端节点**：管理员可在插件市场集中配对部署器、轮换凭据、按节点/插件/状态分页核查与清理终态部署任务，并集中管理 SSH 远端节点（保留待确认命令并在目标失效时阻断误提交；桌面端在存在运行中任务时提示休眠与退出风险）。
- **样本门禁更新与自动回滚**：插件更新统一按新安装身份拉起候选制品，经独立探活与固定样本真实推理验证后执行单次路由与项目服务池切流（旧任务保持原版本）；候选失败自动恢复旧制品并复测，复测失败停流并告警 `rollback_failed_halted`。
- **安全档位与认证错误隔离**：默认使用 `PLUGIN_SECURITY_PROFILE=default`，放行回环与 RFC1918 私网并支持可选 Bearer 令牌，硬阻断公网明文 HTTP、元数据、链路本地与重定向；设为 `PLUGIN_SECURITY_PROFILE=strict` 时要求内网目标命中 `TRUSTED_INTERNAL_NETWORKS` 且强制携带 Bearer 令牌（不再使用独立的插件出网白名单）。预检与实际请求均固定 DNS 解析目标，拦截元数据、链路本地、危险 IPv6 映射及重定向绕过。插件侧返回 `401/403` 时以独立服务认证错误呈现并保留平台登录会话，绝不静默降级为匿名调用。
- **远端节点一次性配对与自动数据路由**：远端 SSH 主机经 `/api/v1/admin/remote-nodes/*` 一次性确认主机指纹并安装受限 Ed25519 公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`），私钥由 `YOAO_MASTER_KEY` 派生的 `node_ssh_key_wrap` 子密钥封装保存；日常部署、更新与隧道自动复用，指纹漂移立即触发 `fingerprint_mismatch` 暂停操作，解除配对立即作废本地私钥、切断会话与授权并核验远端 `authorized_keys` 清理（离线标记 `cleanup_pending`）。平台分开检查「平台 → 模型」与「模型 → 输入」并按实际运行位置自动路由：同机用本地路径；远端先从模型实际进程/容器探测预签名 URL，直连可达直接走 `direct_url` 且不建隧道；仅当直连失败且节点已配对时才自动建立随机临时端口（`0`）的受限反向隧道，签发绑定项目、作业、对象版本、内容摘要与短有效期的单对象只读授权（不转发完整 API、对象存储、数据库或宿主目录，绝不把 `127.0.0.1`、容器域名或本地路径交给远端节点）。未配对 SSH 的外部直连服务不会被自动接管。
- **训练模型回流**：冻结训练数据 → 成功执行 → 添加候选模型 → 安装到认证实例 → 固定验证样本试用 → 负责人人工发布 → 新任务冻结模型、类别与实例。

## 平台凭据分工

推理插件认证统一使用单一令牌文件 `YOAO_PLUGIN_TOKEN_FILE`（跨不可信网络须走 HTTPS），仅 `/health` 保持公开：

| 凭据 | 交互双方 | 授权范围 |
| :--- | :--- | :--- |
| 平台登录凭据 / API Key | 浏览器或 SDK → 平台 API | 用户角色、项目与 scope 权限 |
| 插件访问 Token（`YOAO_PLUGIN_TOKEN_FILE`） | 平台 API/worker → 推理插件 | 单一服务入口认证（保护 `/setup`、`/predict`、`/control/*`、`/v1/yoao-routing/*` 与模型回流，不授予平台权限） |
| 平台根密钥 | 仅 `api` 持有 | 推理凭据、通知凭据、节点私钥、训练和预览租约使用不同子密钥。调度、输入授权与部署各有独立凭据。 |
| GPU 准入与控制签名凭据 | 平台仲裁组件 → 受管 Backend | 带资源、代际、范围与有效期的执行/控制许可 |

## 统一推理连接与根密钥派生模型

直连时，平台校验服务身份、插件清单和认证配置。平台部署的插件由安装流程管理凭据。两种接入方式都使用插件生命周期，移除连接不删除历史预测。

所有推理服务统一通过单一 `direct_plugin` 连接模型注册与管理（不再区分托管凭据与外部后端模式）：

- **插件认证**：只有受平台监督、仅监听回环地址的本机插件可省略令牌。容器和远端实例由平台单独注入 `YOAO_PLUGIN_TOKEN_FILE`，显式指定的文件无效时拒绝启动。`/health` 公开不代表 `/setup` 或 `/predict` 可以匿名访问。
- **平台侧认证与加密**：在 `PLUGIN_SECURITY_PROFILE=default` 档位下支持可选 Bearer 令牌（`auth_method=none` 或 `token`）；在 `strict` 档位下强制要求 Bearer 令牌。已保存的推理 Token 由 `api` 从根密钥 `YOAO_MASTER_KEY` 经 HKDF-SHA256 派生的 `inference_credentials` Fernet 子密钥静态加密存储。
- **访问和管理分开**：直连令牌只用于访问服务。平台先核实插件身份与启动标识，拒绝把已经绑定注册 ID 或受管 GPU 的实例再次登记。预测前核对当前进程，不为直连创建受管路由密钥。服务换进程后，停用并重新启用连接以确认新进程；断开仅停止派发，不终止对端进程。
- **持久化与恢复**：新装自动生成 `<YOAO_DATA_DIR>/keys/master.key`。仅 API 可读根密钥，其他进程只读取 `capabilities/` 下分配给自己角色的文件。外管时在 API 端二选一设置 `YOAO_MASTER_KEY` 或 `YOAO_MASTER_KEY_FILE`。启动时校验数据库指纹，密钥缺失或指纹不匹配时先恢复同批备份。
- **编辑与轮换**：外部直连实例可通过 `PUT /api/v1/admin/ml-integrations/plugins/installations/{id}/credentials` 原地更新访问凭据（先向目标服务实时探活验证，失败不覆盖现值）；留空编辑 `token` 保留原加密值（不关闭认证）；轮换插件令牌时须两端同步更新 `YOAO_PLUGIN_TOKEN_FILE` 与注册表 Token 后重验健康（见[本机 ML 服务维护](../../ops/deploy/ml-backend-maintenance)）。

## 常见状态排查

| 现象 | 已证明 | 下一步核对 |
| :--- | :--- | :--- |
| 非回环插件启动失败 | 未配置 `YOAO_PLUGIN_TOKEN_FILE` 或文件不可读 | 检查令牌文件路径、权限（`0600`）与非空 ASCII 内容 |
| `/health` 成功或 healthy | 进程可响应健康探针 | 受保护接口认证、模型与 GPU 准入 |
| Backend 返回 `403` | 未通过入口认证 | 核对插件 `YOAO_PLUGIN_TOKEN_FILE` 与注册表 `token` 值一致 |
| `health_stale` | 健康检查超过有效期 | 刷新服务状态后重试；不需要重新批准权重 |
| API 启动报指纹不匹配 | 根密钥与数据库不配套 | 停止写入，按[恢复步骤](/ops/upgrade-guide#master-key-cutover)找回原密钥和同批数据，不能用新钥覆盖 |
| 认证保存返回并发冲突 | 握手期间实例配置变更 | 刷新最新配置后重试 |

实现入口：`apps/api/app/core/master_key.py`、`apps/inference/src/yoao_inference/backend_transport.py`、`services/ml_routing/`、`yoao_plugin_sdk.inference.runtime.plugin_service`；决策参考 [ADR-0050](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0050-ml-backend-service-pools-and-request-routing.md) 与 [ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md)。
