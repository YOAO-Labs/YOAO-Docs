---
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-19
---

# 模型服务注册（全局注册表） {#ml-backend-注册-全局注册表}

模型服务注册表（`/model-market` → **注册管理**）是**全局唯一**的物理实例清单：同一 URL 全局只注册一次，新建项目或项目设置启用时仅**引用同一全局 ID（不复制）**。新增服务连接与插件安装统一归口至[插件市场（`/plugins`）](/plugins/manage/)——模型市场仅负责编辑既有实例与服务池运维。已有外部 HTTP 服务在插件市场只填 `IP:端口` 即可探测连接并在原项目试跑；需平台托管启停、更新与回滚的容器或 `uv_venv` 插件走[安装官方与自定义推理插件](/plugins/manage/inference-install)。两条路径均**不会自动为所有项目启用**。概念与协议见[模型服务接入、路由与认证](../../dev/concepts/ml-backend-routing-and-auth)。

## 关键字段与约束

服务能力（交互标注、图像提示、视频追踪等）在健康检查时从 `/setup` 自动探测，无需手填；名称不要求全局唯一，按实例 ID 与 URL 区分。

| 字段 | 关键约束 |
| --- | --- |
| **URL** | **在未退役实例内全局唯一**（已退役插件记录不占唯一约束，便于自动回收端口）；须为有效 HTTP(S) base URL（无内嵌凭据、query 或 fragment）；**拒绝 loopback**（见下） |
| **认证方式** | `系统托管` / `手动 Token` / `None`；编辑时可直接切换或换 Token（含已纳管 GPU 实例），无需先退役 |
| **GPU 物理资源 & 显存预算** | 必须成对填写；选运维声明的稳定 `gpu_resource_id`，`vram_budget_mb` 不超过该卡 `allocatable_mb`；**留空不等于已确认 CPU** |
| **驱逐优先级** | `eviction_priority` 越大越难被驱逐（可为负），**不是请求队列优先级** |
| **最大并发** | `max_concurrency`（1–32）写入 `extra_params`；始终作为单进程本地背压，`ML_BACKEND_ROUTER_MODE=enforce` 时同步作为跨进程实例上限（与 GPU 显存仲裁相互独立） |

### URL 校验、安全档位与会话保护

- **安全档位（`lan` 与 `strict`）**：新装自托管可启用 `PLUGIN_SECURITY_PROFILE=lan` 与 `PLUGIN_LAN_POLICY_ENABLED`，允许超管直连私网和本机 HTTP 推理服务；升级默认保留原有严格策略。`strict` 模式继续要求出网白名单并拦截回环地址（`localhost`、`127.0.0.1`、`0.0.0.0`、`::1`）。两档均在预检与实际请求时核验解析结果并固定连接目标，拒绝元数据地址、链路本地地址、危险 IPv6 映射与重定向绕过。
- **插件认证错误不登出平台**：输入错误插件 Bearer 令牌或目标服务返回 `401/403` 时，仅提示可识别的服务认证错误并**保留平台登录会话**，不会降级为匿名调用；解除连接仅停止新派发且不停止外部进程。

| 部署位置 | 正确 URL 示例 |
| --- | --- |
| 同 docker-compose 网络 | `http://grounded-sam2-backend:8001` |
| 宿主机 / 局域网 | `http://172.17.0.1:8001`（Linux bridge）/ `http://host.docker.internal:8001`（macOS/Windows） |
| 独立机器 | 监听目标私网接口的 LAN IP / 域名 |

> 浏览器可达或表单「测试连接」成功，**不能替代**「执行进程 → 模型服务 → 签名图片」的双向可达性验证；若目标主机仅可出站 SSH 而无法直连对象存储回程，请使用受限 SSH 数据通道（见[安装推理插件](/plugins/manage/inference-install#3-按需-ssh-远端安装与离线交付包)）。

## 认证模式与健康检查语义

- **系统托管**：按部署配置的可信地址识别（默认含 YOLO、ONNXTools、RapidOCR；Grounded SAM 2 与 SAM 3 须显式加入），不按插件名或是否本机判断。保存时额外校验 `/managed-auth` 握手（不经代理、不跟随重定向），**握手失败阻断保存**；普通 `/health` 成功不等于认证就绪。旧部署首次启用须升级支持共享凭据的固定镜像并重建容器挂载，后续同步凭据无需重建；再次初始化仅复用同步、不轮换。也可在[系统设置](../reference/settings#ml-服务认证与维护)统一初始化同步（不覆盖手动 Token）。
- **手动 Token / None**：服务端要求 Bearer 且未用系统托管时选手动 Token（编辑留空保留原值；从系统托管切回必填；YOLO 优先 `YOLO_MANAGED_MODELS_TOKEN`，模型回流要求 ≥32 字符）。`None` 始终不发凭据且不会回退读取本地托管凭据。
- **凭据修改与并发冲突**：认证属于全局实例，修改后所有引用项目共用新凭据并清空原健康缓存，须重新健康检查后使用。握手期间发生并发修改返 `409`，保留后提交配置。
- **健康检查与预热边界**：普通 `/health` 失败不阻断创建（状态标 `connected` / `error` / `disconnected`）；「测试连接」仅探 `/health`、不落库，系统托管模式禁用测试连接。声明支持预热不等于模型已加载；项目预热要求服务已启用于该项目，全局 reload/unload 仅超管可用。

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

- **物理删除（仅超管）**：若有运行中预测任务、未完成 GPU 退役，或安全检查未确认停流与后台任务结束，均返冲突/不可用并保留数据。通过后解除池成员关系（若为原兼容实例则停用所属池并清除项目主绑定），历史预测按外键保留。从未纳管 GPU 的实例通过检查即可删；有 GPU 历史的实例须走完退役与回收。
- **项目管理员**：无权物理删除，仅可在「项目设置 → 模型服务」取消勾选停用（不影响其他项目）。

## 相关观测与审计

- **观测与试启动**：`/observe` 直连 env 配置容器查看健康/变体；试启动仅在新协议能严格证明全部 pool/builder/borrower 为空（旧协议保守检查图像池、视频池与活跃会话）时才预热并自动还原。
- **模型回流边界**：全局注册不会自动将权重加入项目模型；训练权重注册与发布见[模型回流与默认预标](../online-learning/models)。
- **审计命名空间**：覆盖 `ml_registry.*`、`ml_plugin_installation.*`（不记 Token）、`ml_service_pool.*`、`ml_backend.*`，见[审计日志](./audit-logs)。

相关：[模型市场](./model-market) · [启用模型服务](../projects/ml-backends) · [Inference Protocol v2](/plugins/protocols/inference-v2) · [本机 ML 服务维护](../../ops/deploy/ml-backend-maintenance)
