---
audience: [annotator]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 视频关键帧传播与 AI 追踪

## 复制后续 vs AI 追踪 vs 画布级发现

| 机制 / 入口 | 作用范围 | 核心差异 |
| --- | --- | --- |
| **复制后续**（选中卡） | 当前轨迹 | 纯前端几何原样复制（不调 AI），立刻落库可整体撤销；开启采样按网格数计算 |
| **延展此轨迹**（`Ctrl+B` / 右键） | 当前单条 bbox/Mask 轨迹 | 调 AI 追踪，先产候选审阅后仅回填该轨迹，不建新目标 |
| **批量延展**（多选 ≥ 2 条轨迹） | 所选多条轨迹（当前帧视图） | 同一个作业并行追踪，按目标与帧窗审阅后各自回填原轨迹 |
| **顶部「追踪」** | 画布级新建 | 发现或播种多个新目标，接受后新建轨迹，**不修改当前选中轨迹** |

<DocsVideo
  src="/media/video/propagate-track-vs-copy.mp4"
  poster="/media/video/propagate-track-vs-copy-poster.webp"
  alt="同一辆中间卡车从 F0 到 F30 的几何复制与 AI 延展结果对比"
  caption="几何复制保留原框尺寸会偏离变化目标；AI 延展随尺度与位置变化。"
/>

- **时间轴方向与范围**：方向为「更晚帧 →」「← 更早帧」「⇆ 双向」；可按住 **`Shift` 在时间轴直接拖选范围**（大范围提示分窗数；开启帧采样按网格计，内部仍按源帧追踪，**接受后仅持久化落在采样网格上的帧**）。时间轴紫色「AI 影响范围」仅为面板打开时的预览，不代表正在运行。

<DocsVideo
  src="/media/video/tracker-range.mp4"
  poster="/media/video/tracker-range-poster.webp"
  alt="按住 Shift 刷选时间轴范围并把自定义范围回填到 AI 追踪面板"
/>

## 模型选择与种子交互

模型列表只显示项目已启用、已连接且平台能执行的选项。名称、说明、点框种子、输出类型和模型档位随服务变化。组合发现只在画布级「追踪」中出现，不能把两台服务的能力拼在一起。下表以官方插件为例：

| 模型 | 输入要求 | 适用场景与特点 |
| --- | --- | --- |
| **SAM2 · 点框追踪** | 轨迹框或点/框种子 | 可选服务提供的变体，未指定时按服务默认档位执行 |
| **SAM3 · 点框交互追踪** | 点/框种子 + 视频记忆 | 跨帧多正负点精确指定目标与中途纠偏 |
| **SAM3 · 文本检测追踪** | 必填英文文本描述 | 自动发现多目标（工作台仅文本，视觉示例走 API） |
| **SAM3 · 文本发现并逐目标追踪** | 必填文本描述 + 目标类别 | 先按描述发现目标，再逐个追踪 |

- **切换模型**：如果新模型不支持已采集的种子，请切回原模型或清空种子后再开始。服务不再提供的变体不会随请求提交。
- **修正 Mask**：优先使用修正后的像素，每个方向的传播范围受模型有效窗口限制。只有不支持原生修正时才提示使用外接框，须明确确认；需要文本的模型还要填写描述。

- **种子规则**：点模式单击加正点、**`Alt + 单击`** 加负点；框模式拖框；同目标可跨帧混用点与框并累积提示（首次种子帧仍为传播锚点）；跟错目标时优先在出错帧补负点而非盲目扩范围。画布级多目标须点「+ 新目标」区分；批量延展前须把播放头停在所选轨迹均有框的帧。

<details>
<summary>查看文本发现、combo 追踪、多正点 / 正负点 / 框种子与批量延展演示</summary>

<DocsVideo
  src="/media/video/tracker-text-discovery.mp4"
  poster="/media/video/tracker-text-discovery-poster.webp"
  alt="输入 bus 后筛选左右两辆完整公交车，跨帧核对并采纳为两条视频轨迹"
/>

<DocsVideo
  src="/media/video/tracker-combo-discovery.mp4"
  poster="/media/video/tracker-combo-discovery-poster.webp"
  alt="选择 SAM3 发现追踪 combo，用文本发现公交车后跨两个窗口核对稳定身份并采纳"
/>

<DocsVideo
  src="/media/video/tracker-cross-frame-points.mp4"
  poster="/media/video/tracker-cross-frame-points-poster.webp"
  alt="为左右两辆公交车分别添加跨帧正点，追踪后拖动时间轴核对两个候选"
/>

<DocsVideo
  src="/media/video/tracker-positive-negative.mp4"
  poster="/media/video/tracker-positive-negative-poster.webp"
  alt="为两辆公交车添加正点和红色负点，追踪后跨帧核对候选"
/>

<DocsVideo
  src="/media/video/tracker-box-seed.mp4"
  poster="/media/video/tracker-box-seed-poster.webp"
  alt="沿左右两辆公交车完整车身绘制框种子并同时追踪"
/>

<DocsVideo
  src="/media/video/track-batch-propagate.mp4"
  poster="/media/video/track-batch-propagate-poster.webp"
  alt="多选左右两条公交车轨迹，一次批量延展后跨帧复核并回填两条原轨迹"
/>

</details>

## 运行、取消与候选审阅 {#运行取消与候选审阅}

<DocsVideo
  src="/media/jobs/video-tracker-job-states.mp4"
  poster="/media/jobs/video-tracker-job-states-poster.webp"
  alt="视频追踪任务页对比运行中、待审阅、已采纳和已丢弃状态，按项目与状态筛选后返回对应视频工作台"
/>

- **审阅与部分决定**：追踪（或取消后已算出的部分帧）先暂存为 Job 候选，通过「AI 追踪候选」审阅条勾选目标与起止源帧执行「接受所选 / 拒绝所选」。停靠状态的「视频追踪」面板不受全局 `Esc` 误关，报错时展示对应的恢复指引。刷新自动恢复待审作业；**人工关键帧默认受保护**，命中时二次确认覆盖并记审计。源轨迹在运行中被删/锁/改时拒绝接受以防误建新轨。
- **取消与退役门禁**：取消状态提交不代表物理推理立刻结束；删除项目或解绑数据集若报 `409 video_execution_not_retired`，须等后台退役完全结算再重试。
- **输入冻结与 Mask 纠错**：作业固定提交时的视频输入副本，中途改项目采样不影响本次作业；Mask 漂移重传播仅每条轨迹同时允许 1 个活跃纠错作业，详见[Mask 像素编辑器 · 错帧纠正与重传播](./mask-brush#视频单帧-maskmask-轨迹与错帧重传播)。

## 常见问题

- **范围被拒绝**：协作模式下普通标注员须持有覆盖该范围的 segment 锁，且范围不可跨 segment。
- **多边形 / 折线轨迹无 AI 追踪**：当前仅矩形框与 Mask 轨迹开放工作台 AI 追踪。
- **SAM3 文本追踪只在首窗有结果**：确认 SAM3 服务已升级至最新镜像（新版会把上窗末框作下窗正提示）。
