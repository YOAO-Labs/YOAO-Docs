---
audience: [dev, ops, super_admin]
type: explanation
status: stable
last_reviewed: 2026-12-19
---

# 模型服务接入、路由与认证

服务在线、入口认证成功、项目启用与模型发布各自独立检查。操作入口见[ML Backend 注册表](../../user-guide/superadmin/ml-backend-registry)、[模型回流](../../user-guide/online-learning/models)与[系统设置](../../user-guide/reference/settings#ml-服务认证与维护)。

## 服务实例、模型与服务池

| 对象 | 含义 | 影响范围 |
| :--- | :--- | :--- |
| 模型与权重 | 算法、类别与参数文件 | 推理任务与精度 |
| Backend 服务实例 | 全局注册表中的 URL、认证与健康状态 | 请求去向与携带凭据 |
| 服务池 | 能力指纹一致的实例组（注册自动建单实例池，每实例至多属一池） | 可互换承接请求的实例集合 |
| 项目启用 / 候选模型 / 当前发布 | 项目对服务池的引用、冻结训练权重与人工确认发布 | 项目可调服务与受控预标版本 |

- 访问 Token 对应服务实例（同一实例多权重、多项目共用；项目权限由平台检查）。路由 lineage 同时保存 `pool_id` 与实际 `registry_id`；从环境移除实例仅标 `disconnected` 保留历史。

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

- **插件身份与多运行模式**：受管推理插件同时支持容器（绑定不可变 OCI `@sha256` 摘要）与无 Docker 的 `uv_venv`（绑定类型化 OS 进程身份：`pid`、`pgid`、`start_ticks`、`host_boot_id`、`launch_generation`、`lockfile_sha256`），以及外部直连 HTTP 服务。`disable` 在全部路由模式阻断新流，`quiesce` 须待全部在途执行与 Tracker 范围完成精确退出并返回 `safe_to_stop` 方可停机。
- **样本门禁更新与自动回滚**：插件更新统一按新安装身份拉起候选制品，经独立探活与固定样本真实推理验证后执行单次路由与项目服务池切流（旧任务保持原版本）；候选失败自动恢复旧制品并复测，复测失败停流并告警 `rollback_failed_halted`。
- **安全档位与认证错误隔离**：新装环境可启用 `PLUGIN_SECURITY_PROFILE=lan`（升级默认维持原限制），允许超管连接私网与本机 HTTP 推理服务，`strict` 保留完整白名单与审批；预检与实际请求均固定 DNS 解析目标，拦截元数据、链路本地、危险 IPv6 映射及重定向绕过。插件侧返回 `401/403` 时以独立服务认证错误呈现并保留平台登录会话，绝不静默降级为匿名调用。
- **远端推理受限 SSH 数据通道**：分开检查「平台 → 模型」与「模型 → 输入」连通性。仅可出站 SSH 而无法直连对象存储回程时，按需建立绑定项目、作业、对象版本、内容摘要与有效期的受限转发通道（仅暴露指定输入，不转发完整 API、对象存储、数据库或宿主目录），禁止直接把 `127.0.0.1`、容器域名或本地路径交给远端节点。
- **训练模型回流**：冻结训练数据 → 成功执行 → 添加候选模型 → 安装到认证实例 → 固定验证样本试用 → 负责人人工发布 → 新任务冻结模型、类别与实例。

## 平台凭据分工

Backend 访问凭据为部署本地生成的 32 字节（64 位十六进制）随机 Bearer Token（`Authorization: Bearer <token>`，跨不可信网络须走 HTTPS），默认仅 `/health` 与 `/metrics` 公开：

| 凭据 | 交互双方 | 授权范围 |
| :--- | :--- | :--- |
| 平台登录凭据 / API Key | 浏览器或 SDK → 平台 API | 用户角色、项目与 scope 权限 |
| Backend 访问 Token | 平台 API/worker → Backend | 服务入口认证（保护 `/setup`/推理/加载/卸载/追踪，不授予平台权限） |
| GPU 准入与控制签名凭据 | 平台仲裁组件 → 受管 Backend | 带资源、代际、范围与有效期的执行/控制许可 |

## 系统托管凭据如何生成和同步

系统托管支持五个官方 provider（由 `ML_MANAGED_BACKEND_URLS` 固定各 provider 可信 HTTP origin；默认启用 YOLO/ONNXTools/RapidOCR，SAM 需显式配置）：

| provider | Compose 服务 | 默认宿主机凭据文件 |
| :--- | :--- | :--- |
| `gsam2` / `sam3` | `grounded-sam2-backend` / `sam3-backend` | `data/inference-auth/{gsam2,sam3}/token` |
| `yolo` / `onnxtools` / `rapidocr` | `{yolo,onnxtools,rapidocr}-backend` | `data/inference-auth/{yolo,onnxtools,rapidocr}/token` |

- API 启动为可信 provider 创建/复用私有文件（子目录 `0700`、文件 `0600`），各容器仅只读挂载自身子目录，worker 读已同步注册表值。平台禁代理/重定向并校验 `/managed-auth` 返回正确 provider 与 `managed` 模式，再由 Native owner 锁 Registry 比对地址与认证修订原子写入（并发变更返冲突）。
- **认证优先级与边界**：
  - `none` 仅限确认匿名调用的外部服务；留空编辑手动 Token 保留旧值（不关闭认证）。
  - 手动变量 `AAP_BACKEND_AUTH_TOKEN`（≥32 字符）覆盖文件凭据，YOLO 的 `YOLO_MANAGED_MODELS_TOKEN` 优先级更高；修改环境变量或挂载须重建目标容器（见[本机 ML 服务维护](../../ops/deploy/ml-backend-maintenance)）。
  - 再次初始化仅复用文件并同步，**不轮换凭据**；更换凭据须两端协调后重验健康。

## 常见状态排查

| 现象 | 已证明 | 下一步核对 |
| :--- | :--- | :--- |
| 本地凭据已初始化 | 私有文件可读有效 | 服务镜像升级、只读挂载与认证模式匹配 |
| `/health` 成功或 healthy | 进程可响应健康探针 | 受保护接口认证、模型与 GPU 准入 |
| Backend 返回 `403` | 未通过入口认证 | 文件、手动变量优先级、注册表认证方式与两端值一致 |
| 认证保存返回并发冲突 | 握手期间实例配置变更 | 刷新最新配置后重试 |

实现入口：`services/managed_inference_auth.py`、`services/ml_client.py`、`services/ml_routing/`、`yoao_backend_runtime.backend_auth`；决策参考 [ADR-0050](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0050-ml-backend-service-pools-and-request-routing.md)。
