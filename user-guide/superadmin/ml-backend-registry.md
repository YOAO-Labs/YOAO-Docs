---
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-15
---

# 模型服务注册（全局注册表） {#ml-backend-注册-全局注册表}

个人版和团队版均在[插件市场](/plugins/manage/inference-install)接入推理服务。可以安装插件，也可以直连提供有效插件清单的服务。个人版默认使用与项目兼容的已激活插件，项目可单独停用。团队版须为项目启用。

升级后，已有插件继续使用。环境变量不会创建、更新或断开实例。历史非插件记录保留，不能用于新推理。同一地址被旧记录占用时，先检查关联项目与在途任务，再由管理员清理旧记录并通过插件市场重新接入。

## 关键字段与约束

服务能力（交互标注、图像提示、视频追踪等）在健康检查时从 `/setup` 自动探测，无需手填；名称不要求全局唯一，按实例 ID 与 URL 区分。

| 字段 | 关键约束 |
| --- | --- |
| **URL** | 未退役实例内全局唯一。使用执行进程可达的 HTTP(S) 地址，访问令牌单独填写 |
| **认证方式** | 直连服务按安全策略提供令牌，严格模式必须认证 |
| **GPU 物理资源 & 显存预算** | 必须成对填写；选运维声明的稳定 `gpu_resource_id`，`vram_budget_mb` 不超过该卡 `allocatable_mb`；**留空不等于已确认 CPU** |
| **驱逐优先级** | `eviction_priority` 越大越难被驱逐（可为负），**不是请求队列优先级** |
| **最大并发** | `max_concurrency`（1–32）写入 `extra_params`；始终作为单进程本地背压，`ML_BACKEND_ROUTER_MODE=enforce` 时同步作为跨进程实例上限（与 GPU 显存仲裁相互独立） |

### 直连地址与网络策略

地址必须符合部署的网络策略。容器内的回环地址指向容器自身，连接宿主机或其他服务时请使用对应的可达地址。

| 部署位置 | 正确 URL 示例 |
| --- | --- |
| 同 docker-compose 网络 | `http://grounded-sam2-backend:8001` |
| 宿主机 / 局域网 | `http://172.17.0.1:8001`（Linux bridge）/ `http://host.docker.internal:8001`（macOS/Windows） |
| 独立机器 | 监听目标私网接口的 LAN IP / 域名 |

> 浏览器访问成功不能代替执行进程到模型服务、模型服务到签名图片的双向可达性验证。

## 认证模式与健康检查语义

- **直连** 通过服务自检和插件清单校验后接入。认证失败时不会改用匿名连接。
- **凭据修改与并发冲突**：认证属于全局实例，修改后所有引用项目共用新凭据并清空原健康缓存，须重新健康检查后使用。握手期间发生并发修改返 `409`，保留后提交配置。
- **健康检查** 只反映服务当前响应情况，不能代替插件激活、权重审核和项目启用。

<span id="可安装推理插件" aria-hidden="true"></span>

## 可安装推理插件

容器与直连模式的官方或第三方推理插件均统一归口至[插件市场（`/plugins`）](/plugins/manage/)进行目录管理、宿主部署器一键容器部署、资产批准与实例运行态查看；CLI 安装与迁移入口见：

- [安装官方与自定义推理插件](/plugins/manage/inference-install) — 插件市场多节点部署器与 `yoao plugins` CLI 全流程
- [历史清单与本地收据迁移](/plugins/manage/legacy-migration) — `alembic plugin_capabilities_inventory` 与 `yoao plugins migrate-state`

<span id="历史清单与本地收据迁移" aria-hidden="true"></span>

## 服务池、接流状态与能力变更审核

每个注册实例自动获得一个单成员服务池（服务池是路由逻辑边界，可包含多个 capability 指纹完全一致的等价实例）；激活或注册插件时自动启用该单实例服务池，退役或撤销预留时自动移除成员并删除空池。`off` / `observe` 模式沿用原有实例选择，`enforce` 模式在合格成员间路由；**停止接流与安全检查在所有模式下均生效**。强制路由下的直连实例还须先完成运维侧[路由连续性绑定](/api/guides/inference-runtime#route-continuity)。

- **加入成员**：须与池内现有成员 capability 指纹 **exact match**（同 `models[]`、请求 schema、variant 组合与 tracker，不含 URL/GPU/VRAM/residency），不匹配返 `409` 并返回 diff。同一实例只能属于一个服务池；重复加入仅更新权重、不重置接流状态。
- **`drain` / `resume`**：`drain`（`active → draining`）停止派发新执行，在飞请求与已固定实例的追踪作业继续完成；`resume`（`draining → active`）恢复接流，均幂等。**只影响路由接流，不卸载模型权重**。`disabled` 成员不可直接 resume。
- **能力变更审核（Capability Drift）**：健康刷新检测到 `/setup` 合同偏离池基线时，自动将成员置 `disabled`（若为 legacy 实例同时停用服务池）。超管须通过「审核能力变更」核对 diff 并确认：确认时重新探活校验指纹未二次变化，且池内无其他不一致的 `active`/`draining` 成员才原子更新基线并恢复；**不会自动放行 capability superset**。若实例已回滚原基线，仅恢复状态不改基线。
- **受保护变更与卸载安全顺序**：修改 URL、GPU 资源、显存预算、驱逐优先级、运行参数，或执行卸载/移除成员前，**纳管实例必须先 `drain`**，等待后台执行实际结束并完成模型卸载。新鲜零在途观测仅允许提交卸载请求，**超时、断连、缓存清空或租约过期均不能证明任务已结束**；GPU 自动驱逐丢失回包后也会复查健康，仅凭新鲜匹配证据回收预算。升级后须先完成[后端控制绑定](../../api/guides/inference-runtime#持久路由执行权)。
- **并发与断连**：安全检查后成员被 resume、移池或路由代次变更返 `409`，须重读状态后重新 drain；删除清理遇到并发保存项目配置同样 `409` 回滚。空池才可删除。

## 删除 {#删除}

- **移除插件** 使用插件市场的移除流程。直连服务由外部维护，移除连接不会关闭外部进程。
- **历史记录清理（仅超管）**：若有运行中预测任务、未完成 GPU 退役，或安全检查未确认停流与后台任务结束，均返冲突/不可用并保留数据。通过后解除池成员关系（若为原兼容实例则停用所属池并清除项目主绑定），历史预测按外键保留。从未纳管 GPU 的实例通过检查即可删；有 GPU 历史的实例须走完退役与回收。
- **项目管理员**：无权物理删除，仅可在「项目设置 → 模型服务」取消勾选停用（不影响其他项目）。

## 相关观测与审计

- **观测与试启动**：`/observe` 按已激活插件实例查询健康状态和可用变体；试启动仅在新协议能严格证明全部 pool/builder/borrower 为空（旧协议保守检查图像池、视频池与活跃会话）时才预热并自动还原。
- **模型回流边界**：全局注册不会自动将权重加入项目模型；训练权重注册与发布见[模型回流与默认预标](../online-learning/models)。
- **审计命名空间**：覆盖 `ml_registry.*`、`ml_plugin_installation.*`（不记 Token）、`ml_service_pool.*`、`ml_backend.*`，见[审计日志](./audit-logs)。

相关：[模型市场](./model-market) · [启用模型服务](../projects/ml-backends) · [Inference Protocol v2](/plugins/protocols/inference-v2) · [本机 ML 服务维护](../../ops/deploy/ml-backend-maintenance)
