---
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 模型服务注册（全局注册表） {#ml-backend-注册-全局注册表}

模型服务注册表（`/model-market` → **注册管理**）是**全局唯一**的物理实例清单：同一 URL 全局只注册一次，新建项目或项目设置启用时仅**引用同一全局 ID（不复制）**。新增服务连接与插件安装统一归口至[插件市场（`/plugins`）](/plugins/manage/)——模型市场仅负责编辑既有实例与服务池运维。已有外部 HTTP 服务在插件市场只填 `IP:端口` 即可探测连接并在原项目试跑；需平台托管启停、更新与回滚的容器或 `uv_venv` 插件走[安装官方与自定义推理插件](/plugins/manage/inference-install)。在默认 `YOAO_EDITION=team` 模式下，两条路径均**不会自动为所有项目启用**；仅当部署显式配置 `YOAO_EDITION=personal` 时，已获准且活跃的兼容服务才按需对新旧项目自动可用（单项目显式停用仍优先生效）。概念与协议见[模型服务接入、路由与认证](../../dev/concepts/ml-backend-routing-and-auth)。

## 关键字段与约束

服务能力（交互标注、图像提示、视频追踪等）在健康检查时从 `/setup` 自动探测，无需手填；名称不要求全局唯一，按实例 ID 与 URL 区分。

| 字段 | 关键约束 |
| --- | --- |
| **URL** | **在未退役实例内全局唯一**（已退役插件记录不占唯一约束，便于自动回收端口）；须为有效 HTTP(S) base URL（无内嵌凭据、query 或 fragment）；网络范围由安全档位控制（见下） |
| **认证方式** | `Bearer Token`（`token`）或 `无认证`（`none`，仅 `default` 档位可选）；统一编辑弹窗中，外部直连插件支持在「更新访问凭据」区块经实时探活原地更新 Token（`PUT /api/v1/admin/ml-integrations/plugins/installations/{installation_id}/credentials`），探测失败不覆盖现值，无需先退役 |
| **GPU 物理资源 & 显存预算** | 必须成对填写；选运维声明的稳定 `gpu_resource_id`，`vram_budget_mb` 不超过该卡 `allocatable_mb`；**留空不等于已确认 CPU**；插件实例点击「暂停接流」后可在编辑弹窗原地调整显存预算、最大并发与驱逐优先级 |
| **驱逐优先级** | `eviction_priority` 越大越难被驱逐（可为负），**不是请求队列优先级** |
| **最大并发** | `max_concurrency`（1–32）写入 `extra_params`；始终作为单进程本地背压，`ML_BACKEND_ROUTER_MODE=enforce` 时同步作为跨进程实例上限（与 GPU 显存仲裁相互独立） |

### URL 校验、安全档位与会话保护

- **安全档位（`default` 与 `strict`）**：默认档位 `PLUGIN_SECURITY_PROFILE=default` 放行回环与 RFC1918 私网地址，并支持可选 Bearer 令牌；高隔离环境显式设置 `PLUGIN_SECURITY_PROFILE=strict` 时，内网目标必须命中 `TRUSTED_INTERNAL_NETWORKS`（CIDR/主机列表）且强制要求 Bearer 令牌。两档均在预检与实际请求时核验解析结果并固定连接目标，硬阻断公网明文 HTTP、云元数据地址、链路本地地址、危险 IPv6 映射与重定向绕过。
- **插件认证错误不登出平台**：输入错误插件 Bearer 令牌或目标服务返回 `401/403` 时，仅提示可识别的服务认证错误并**保留平台登录会话**，不会降级为匿名调用；解除连接仅停止新派发且不停止外部进程。

| 部署位置 | 正确 URL 示例 |
| --- | --- |
| 同 docker-compose 网络 | `http://grounded-sam2-backend:8001` |
| 宿主机 / 局域网 | `http://172.17.0.1:8001`（Linux bridge）/ `http://host.docker.internal:8001`（macOS/Windows） |
| 独立机器 | 监听目标私网接口的 LAN IP / 域名 |

> 浏览器可达或直连探测成功，**不能替代**「执行进程 → 模型服务 → 签名图片」的双向可达性验证；未配对 SSH 的外部直连服务须保证模型服务可直连对象存储预签名地址（平台不会自动接管），若目标主机无法直连对象存储回程，请先完成远端节点一次性配对以启用自动受限反向隧道回退（见[安装推理插件](/plugins/manage/inference-install#remote-node-pairing)）。

## 认证模式与健康检查语义

- **接入地址**：先填写服务地址。对端要求认证或管理员开启严格策略时，再提供对端签发的令牌。不要填写平台内部令牌。认证失败时核对对端配置，不要重复登记同一服务。已绑定的受管服务只能从原安装启用项目。外部服务断开后可用同一地址重新连接。
- **Token 保存与留空语义**：服务端启用认证或平台处于 `strict` 档位时选择 `token`（编辑留空保留原加密值，不关闭认证；受控模型回流要求 ≥32 字符，由 `api` 使用 `YOAO_MASTER_KEY` 派生的子密钥加密存储）。仅在 `default` 档位且确认目标为本地无令牌开发服务时选 `none`（始终不发认证头）。
- **凭据修改与并发冲突**：认证属于全局实例，外部直连插件通过统一编辑弹窗原地更新访问凭据前会实时探活校验（失败保留原凭据），更新后所有引用项目共用新凭据并清空原健康缓存，须重新健康检查后使用。保存期间发生并发修改返 `409`，保留后提交配置。
- **健康检查与预热边界**：探测只读取 `/health` 和 `/setup`，不登记。连接前必须核实可达性、插件身份、能力和当前进程；重新启用时再次核验。健康检查已过期时请刷新服务状态，再发起预标注。声明支持预热不等于模型已加载；项目预热要求服务已启用于该项目，全局 reload/unload 仅超管可用。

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

## 删除与异步移除 {#删除}

- **单次确认异步移除（插件市场入口，仅超管）**：受管容器/`uv_venv` 实例执行「卸载」，外部直连服务执行「断开」。一次确认即发起异步移除作业（`POST /api/v1/admin/ml-integrations/plugins/installations/{installation_id}/remove` 返回 `202`）并立即停止新派发：外部直连断开不终止外部进程；刷新持续显示「正在移除」，重复提交幂等复用活动作业；若排空超时或清理状态不明，转入待核查并提供「继续核对」而不把超时当完成。
- **物理删除（仅超管）**：若有运行中预测任务、未完成 GPU 退役，或安全检查未确认停流与后台任务结束，均返冲突/不可用并保留数据。通过后解除池成员关系（若为原兼容实例则停用所属池并清除项目主绑定），历史预测按外键保留。从未纳管 GPU 的实例通过检查即可删；有 GPU 历史的实例须走完退役与回收。
- **项目管理员**：无权物理删除或卸载，仅可在「项目设置 → 模型服务」取消勾选停用（不影响其他项目；`personal` 模式下显式停用也会覆盖该项目的自动可用性）。

## 相关观测与审计

- **统一插件接入边界**：所有推理服务均须通过[插件市场（`/plugins`）](/plugins/manage/)安装或地址直连；平台不再通过环境变量自动挂载未注册推理容器。升级前残留的非插件历史实例在注册管理中标记为「历史实例，请在插件市场重新连接」，不能用于新推理，并禁用健康检查、编辑、恢复接流与卸载操作；若同一地址被旧记录占用，先检查关联项目与在途任务，再由管理员清理旧记录并通过插件市场重新接入。
- **观测**：`/observe` 仅观测通过插件接入且已激活的推理实例的健康、变体与显存池状态。
- **模型回流边界**：全局注册不会自动将权重加入项目模型；训练权重注册与发布见[模型回流与默认预标](../online-learning/models)。
- **审计命名空间**：覆盖 `ml_registry.*`、`ml_plugin_installation.*`（不记 Token）、`ml_service_pool.*`、`ml_backend.*`，见[审计日志](./audit-logs)。

相关：[模型市场](./model-market) · [启用模型服务](../projects/ml-backends) · [Inference Protocol v2](/plugins/protocols/inference-v2) · [本机 ML 服务维护](../../ops/deploy/ml-backend-maintenance)
