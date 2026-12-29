---
audience: [project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-22
---

# 模型市场（/model-market）

模型市场包含三个视图（`tab=models|protocol|registry`）。项目管理员仅可见本人项目的模型目录与只读的「服务池 / 实例」视图；GPU 资源、项目绑定、问题中心与全部变更操作仅限 `super_admin`。原独立的「运行时观测」视图已收口至插件市场实例治理视图（访问 `/model-market?tab=runtime` 自动跳转至 `/plugins?tab=governance`）。

> **服务端角色裁剪**：项目管理员视图中隐藏的 `routing_policy`、权重、GPU UUID、显存预算与内部诊断在服务端直接裁剪为 `unknown` / `null`（非仅前端隐藏）；普通成员在工作台读取项目可用模型不会获得模型市场权限。

## 模型目录与协议能力

- **分组与版本规则**：同一服务池、同一任务的系列变体（如 YOLO11 n/s/m/l/x）合并为一行，多规格须在详情中选具体规格，避免默认误选首项；不同服务池、任务及项目训练版本保持独立。打开详情或切换规格读取缓存，**不下载权重、不解析 `.pt`、不占 GPU**。
- **可见 ≠ 可用**：目录和协议能力页可能展示静态定义或缓存，不代表权重已获准下载、服务在线或项目已启用；须在「注册管理」核对实时连通性并由项目负责人启用。协议能力页「查看模型」旁的计数为目录规格/版本数，非在线实例数。
- **训练版本可见性**：普通预标与工作台仅使用已发布且未归档版本，候选版本只在[模型与发布](../online-learning/models)页试用；「项目当前发布」是别名，不新增目录项；已排队任务始终使用提交时冻结的版本。
- **SAM 插件准入与退役**：官方 Grounded-SAM2 与 SAM3 使用独立插件固定镜像，各自维护资产清单；SAM3 两份权重各有独立授权门禁（见[核心模块边界与按需部署](/dev/concepts/module-deployment#inference-plugin-admission)）。新安装须取得新身份并由项目显式启用，旧任务与收据不迁写；旧实例仅在停用准入且在途执行、会话与全部模型池真实排空后才可退役（离线/错误状态本身不是删除依据）。

### 类别来源标记

| 标记 | 含义与约束 |
| --- | --- |
| 来自权重 · 已核验 | 安装/加载时已读取该权重原生类别，绑定具体权重摘要 |
| 来自训练配置 · 待权重核验 | 候选保留训练类别，尚未过权重安装校验 |
| 预置声明 · 未核验 | 内置模型沿用静态声明，尚无该规格核验记录 |
| 按本次提示确定 | 开放词表模型类别由每次文本/视觉提示决定 |
| **权重类别与声明不一致** | 真实权重与声明冲突，须管理员核对，**不能沿用旧类别索引过滤** |

> 训练模型的原生类别索引用于过滤模型输出，项目绑定名称用于下游父框过滤，二者分开保存。

## 运行态观测与 5 项推理就绪检查（仅超管）

实例级运行态观测与 **5 项推理就绪检查清单**（容器与端点连通性、模型权重资产审批、显存自动调度与准入、服务池路由状态、临时推理存储桶版本控制）统一展示在插件市场实例治理视图（`/plugins?tab=governance`）及插件抽屉「配置」标签中。已通过的检查项默认折叠为摘要（「查看 N 项通过检查」/「N 项检查全部通过」），仅突出展示阻塞项、警告项与优先修复动作（例如「审批权重资产」）；`gpu_admission_denied`、未审批权重资产与服务池不可用等错误会直接翻译为带处理指引的中文提示。

底层观测数据基于 `topology` 与 `runtime-snapshot` 按稳定 ID 关联，分五类数据源（拓扑 / 路由账本 / 健康探活 / GPU 仲裁 / 模型驻留）。**单个数据源失效不抹除其余可信数据**，仅在数据来源区标示 `stale` / `error` 与退避原因。

<DocsVideo
  src="/media/superadmin/model-market/runtime-pools.mp4"
  poster="/media/superadmin/model-market/runtime-pools-poster.webp"
  alt="模型市场运行时观测页依次展示服务池摘要、数据来源、车辆检测双实例及两台实例的详情面板"
  caption="从服务池下钻到实例：核对路由模式、数据新鲜度、权重、当前并发与 GPU 驻留；尚未接入的共享路由指标保持未知语义。"
/>

<DocsVideo
  src="/media/superadmin/model-market/runtime-data-sources.mp4"
  poster="/media/superadmin/model-market/runtime-data-sources-poster.webp"
  alt="模型市场运行时观测页展开数据来源，对比新鲜的拓扑与连接超时的路由账本"
  caption="局部观测源退化不等于全局中断：页面保留 4/5 个可信来源与两个服务池，并在陈旧来源上明确呈现超时原因、上次更新时间和退避状态。"
/>

- **严格未知语义（「暂无路由指标」）**：未上报的 P95、错误率、并发 inflight 与流量分布在合同中保持 `null`，统一显示「暂无路由指标」或「未知」，**绝不回落为 `0` 或「健康」**。缓存中的 `connected` 也不展示为实时健康。
- **驻留计数口径**：仅统计可信探活中处于加载、已驻留或释放中的实例；`unloaded`、未知与过期缓存均不计入。
- **`/observe` 信任边界**：`/observe` 直连 `ML_BACKEND_OBSERVE_URLS` **不带应用层鉴权**，仅可用于可信内网免鉴权地址；需要鉴权的服务必须走「注册管理」。未注册容器不展示权重、可路由状态或流量分布，也不会自动并池。
- **维护安全顺序**：卸载、移池或删除前均须先 `drain` 并等待后台任务实际结束，详见[模型服务注册](./ml-backend-registry)。

## 注册管理关键口径

- **服务池与实例合并视图**：注册管理将「服务池」与「实例」合并为单一「服务池与实例」视图，路由模式与数据新鲜度统一在顶部摘要展示，问题中心收敛为摘要条按需展开。已退役插件自动从服务池、拓扑、运行态快照、实例列表与模型目录中过滤，激活受管插件自动启用其单实例服务池。
- **与插件市场联动**：由插件承载的服务池、实例与 GPU 占用项提供直达 `/plugins?plugin=<id>&pTab=configure`（历史 `pTab=setup` 链接自动归一至 `configure`）的跳转链接，在插件市场右侧抽屉的「配置」标签中内嵌实例端点、健康探活、停流/恢复、单次确认异步卸载或断开、GPU 显存配置与项目绑定摘要。
- **主服务池项目计数**：服务池的「项目」数仅统计以该池为**主服务池**且对当前账号可见的项目，不统计仅启用该池/实例的项目；共用实例的不同池独立计数，空成员池仍可能有主池绑定；无权或读取失败显示「不可用」而非 `0`。
- **GPU 资源与显存调度（仅超管）**：静态声明超售与运行时实际承诺（committed）分开统计；GPU 等待队列与实例等待队列分别计数，未上报不显示 `0`。显存调度状态以白话标签呈现：`observe` 显示为「仅监控（不签发凭证）」，`enforce` 显示为「自动调度（已生效）」。当旧 Redis 显卡账本阻塞收敛时，可触发清理旧账本并重新收敛（对应 `POST /api/v1/admin/ml-integrations/gpu-arbiter/resources/reset-ledger`）。

<DocsVideo
  src="/media/superadmin/model-market/gpu-resources.mp4"
  poster="/media/superadmin/model-market/gpu-resources-poster.webp"
  alt="模型市场 GPU 资源页展示运行时就绪状态、两张卡的静态与运行时预算，并展开阻断卡查看受影响实例"
  caption="从全局就绪性下钻到单卡：区分静态声明与运行时 committed，核对 desired → effective，并从 blocker 资源反查受影响的 L4 实例。"
/>

- **项目绑定与问题中心（仅超管）**：项目绑定依据当前拓扑与已启用实例只读推导（实际配置以项目设置为准），项目已启用但池内无可路由实例时告警；问题中心按 `code + subject_type + subject_id` 去重，默认按 `blocker → critical → warning → info` 排序。同名对象加「同名 … N/M」区分，跨视图核对以完整 ID 为准。

## 视频追踪观测与独立视频池

模型市场将**图像推理**与**视频追踪**拆为独立模态池：

<DocsVideo
  src="/media/superadmin/model-market/video-pool.mp4"
  poster="/media/superadmin/model-market/video-pool-poster.webp"
  alt="模型市场运行时观测页展开 SAM 3 视频追踪实例，查看独立视频池容量、活跃会话、GPU 驻留与视频权重预热入口"
  caption="视频 tracker 使用独立显存池：从服务池下钻到实例，核对视频池 1/3、活跃会话、SAM 3.1 常驻状态和只作用于视频池的预热入口。"
/>

- **图像池与视频池完全独立**：视频追踪使用独立显存池（不走 DINO），图像预热不替代视频预热；视频预热携带 `modality=video`。未上报 `video_pool` 时显示状态未知，不推断未加载；声明支持预热不代表权重已驻留。
- **窗口与会话约束**：Grounded-SAM2 与 SAM3 PVS 部署模板为 **16 帧窗口、64 帧 context**（跨窗能力以实际配置、已批准权重与设备资格为准）；SAM3 的 PVS（持久上下文）与 multiplex（独立窗口）是不同能力，上下文上限不等于平台实际窗口长度。空闲会话由池持有，卸载须连同会话释放；驱逐或排空后旧上下文失效，不可续接到新加载模型。
- **Mask 与续点边界**：Grounded 文本请求 `output=mask` 走多边形路径，精确原生 Mask 属交互能力；SAM3 不透明续点 token 仅在无歧义单候选交互返回（多候选阶段不返回），不可把模型原生 logits 当作续点数据，无 token 也不影响采纳候选掩码。
- **任务监控入口**：视频追踪任务已并入 [`/ai-pre/jobs`](../projects/ai-preannotate) 的「视频」页签，模型市场仅保留后端与显存池健康观测。

## 编辑既有模型服务实例 {#新建-编辑-backend}

要检查部署失败的原因，打开「插件市场 → 部署器 → 部署任务」。按插件或主机查找任务，打开日志。若提示到实例处理，从任务进入对应实例。SSH 主机指纹变化时，先在「远端节点」核实主机身份再重新配对。

模型市场复用统一的「编辑实例」弹窗管理既有实例与服务池运维（新建服务地址直连、本机/已配对远端节点/离线安装及样本门禁更新统一在[插件市场（`/plugins`）](/plugins/manage/)完成），env 配置的服务自动以 `env` 来源出现。外部直连实例可在弹窗内实时探活并原地更新访问凭据，点击「暂停接流」后可修改最大并发、显存预算与驱逐优先级。表单约束、安全档位、GPU 退役保护与异步移除规则详见[模型服务注册](./ml-backend-registry)（物理删除与异步卸载仅超管可用，有运行中任务返 `409`；项目管理员仅在项目设置取消勾选启用）。

## 历史路由兼容

| 旧路由 | 现行行为 |
| --- | --- |
| `/model-market/video-jobs` | 客户端跳转至 `/ai-pre/jobs?tab=video` |
| `/model-market?tab=failed` | 客户端跳转至 `/ai-pre/jobs?status=failed` |
| `/model-market?tab=catalog` | 按分组迁移至 `tab=protocol` 或 `tab=models` |
| `/model-market?tab=runtime` | 自动跳转至 `/plugins?tab=governance`（运行态观测统一归口插件市场实例治理视图） |
| `/model-market?tab=registry&registry_view=plugins` | 自动跳转至 `/plugins?tab=governance&ext=inference`（全部后端插件治理统一归口插件市场） |
| `/ml-integrations` | 已废弃（无 301，返回 404）；后端 API 仍为 `/admin/ml-integrations/*` |
