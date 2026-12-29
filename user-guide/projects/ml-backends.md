---
audience: [project_admin]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# 启用模型服务 {#启用-ml-后端}

> 适用角色：项目管理员 / 超级管理员。团队版由超级管理员在[插件市场](/plugins/manage/inference-install)接入推理服务，项目管理员在项目内启用。个人版默认使用兼容的已激活插件，可按项目停用。

## 核心机制：服务池绑定与双线路由

- **绑定服务池而非单实例**：项目启用与主模型服务底层绑定的是**服务池**（`ml_backend_pool_id`）；单实例注册后自动对应 singleton 池，超管扩容多实例进池后项目侧无感自动选实例。
- **交互线 / 批量线分流**：项目可启用多个服务，工作台按能力自动路由——交互式工具（智能点/框/Exemplar）选择支持对应提示类型的交互服务；批量预标与文本「找全图」走批量线。例如主服务设 YOLO、同时启用 SAM3，即可分别承接批量检测与智能点。详见[AI 工具组](../workbench/sam-tool.md#交互后端选择多后端)。

<DocsVideo
  src="/media/projects/ml-routing.mp4"
  poster="/media/projects/ml-routing-poster.webp"
  alt="项目启用 YOLO 并设为主模型服务后，工作台单图 AI 使用 YOLO，而 Smart Point 自动选择 SAM3"
  caption="同一项目双线路由：YOLO 作当前题主服务，Smart Point 按 point 能力自动命中 SAM3。"
/>

## 启用服务与设置主模型服务 {#启用一个全局-backend}

<span id="配置-ai-预标注与项目主后端" aria-hidden="true"></span>
<span id="从列表快捷设为项目主后端" aria-hidden="true"></span>

- **启用 ≠ 健康或就绪**：启用清单仅建立项目使用关系，并只读展示上次健康检查的 `/setup` 能力快照（`supported_prompts` / `supported_trackers`）与 `max_concurrency`；超管新安装的推理插件不会自动对项目启用。
- **设为主服务即开启 AI 预标**：在「项目主模型服务」下拉中选中已启用服务即置 `ai_enabled=true`（选「不设置」即关闭），即时生效；调整主服务、去重阈值或「交互式 AI 工具」总开关（`ai_interactive_enabled`，默认开，仅控交互工具不影响批量预标）均无需另点保存。
- **推理参数不在此预设**：阈值等参数由各服务 `/setup.params` 自描述，在工作台单图 AI 或 `/ai-pre` 运行时动态调整；项目级 `box_threshold`（默认 `0.35`）仅作 `/setup` 拉取失败兜底。
- **视频项目主服务模态校验**：视频项目设主服务时须自报 `supported_trackers`，否则拒绝（服务瞬时不可达时放行不卡操作）。
- **视频追踪跨服务路由**：发起视频追踪时，平台先用支持所选 `model_key` 的主服务，不支持则自动选用其他已启用且声明该能力的服务；因此 SAM2 框追踪与 SAM3 文本/点追踪可由不同服务承担。
- **训练模型发布边界**：训练候选须先部署到已验证插件、核对类别序与试用后由负责人人工发布；回滚旧版须在新插件重新部署并人工发布，不可重启退役旧实例。

## 停用、切换与排障

| 操作 / 现象 | 实际影响与排查 |
| --- | --- |
| **停用服务** | 对本项目停用（不影响其他项目也不删全局实例）；若停用的是主服务，`ml_backend_id` 自动置 null，`ai_enabled` 不变。 |
| **切换主服务** | 已有预标注不回滚不重跑；多阶段编排显式指定的服务不受主服务切换影响。 |
| **`ml_backend_pool_not_enabled`** | 请超管在[模型市场](../superadmin/model-market.md)确认全局服务池已启用，勿重复注册实例或换 Token。 |
| **工具栏 AI 图标置灰** | 工具栏按全部已启用交互服务的 `supported_prompts` 判断（非仅看主服务）；悬停看原因，或做健康检查刷新能力快照。 |
