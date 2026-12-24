---
audience: [annotator]
type: how-to
status: stable
last_reviewed: 2026-12-24
---

# AI 工具组

画布手势驱动的 5 个交互式 AI 工具（文本「找全图」属批量线，在「单图 AI」面板或批量预标页使用）。

| 工具 | 快捷键（图片） | 快捷键（视频） | 后端能力要求 | 输出与归属 |
| --- | --- | --- | --- | --- |
| **智能点** | `S` 循环 | `S` | `point` | polygon / 原生 Mask 候选（`region`） |
| **智能框** | `S` 循环 | `D` | `interactive_box` | polygon / 原生 Mask 候选（`region`） |
| **Magic Box** | `G` / `S` 循环 | `G` | `interactive_box` | **直接**弹类别保存紧凑 `bbox` |
| **Exemplar 示例** | `S` 循环 | `E` | `exemplar` | 全图相似实例候选（框/掩膜/成对） |
| **智能笔迹** | —（选中 Mask 后启用） | — | `scribble` + `mask` | 原位精修已存原生 Mask |

> 图片按 `S`（或 `Alt+3`）在 4 个常规工具间循环，**自动跳过当前已启用交互后端都不支持的置灰工具**；视频无循环，四键直达且产出均为**单帧**标注（原生 Mask 落单帧关键帧 Mask 轨迹），切帧清空会话。

## 各工具非显性交互

### 智能点（Smart Point）与智能框（Smart Box）

- **智能点**：单击放正向点，**`Alt + 单击`** 放负向点排除区域；`=`/`+` 切正向、`-` 切负向。多候选代表同一目标备选，接受 1 条即结束本轮。
- **智能框**：拖框提取框内前景轮廓，适合背景杂乱场景。

<DocsVideo
  src="/media/sam/smart-point.mp4"
  poster="/media/sam/smart-point-poster.webp"
  alt="智能点落在真实车辆上并生成轮廓候选"
  caption="智能点生成候选，Tab 切换后选类保存。"
/>

<DocsVideo
  src="/media/sam/smart-box.mp4"
  poster="/media/sam/smart-box-poster.webp"
  alt="智能框对齐真实车辆并生成轮廓候选"
/>

### 智能笔迹（Smart Scribble） {#智能笔迹smart-scribble在已存-mask-上做加减法}

先选中已保存、未锁定的原生 Raster Mask 再启用：直接拖动加绿色正向笔迹，**`Alt + 拖动`** 加红色负向笔迹；同一会话可混用点/框/笔迹反复迭代，按 `Enter` 原位更新原 Mask（不新建重复对象）。

<DocsVideo
  src="/media/sam/smart-scribble.mp4"
  poster="/media/sam/smart-scribble-poster.webp"
  alt="在已保存 Mask 上添加正向和负向智能笔迹并查看精修候选"
/>

### Magic Box

粗框目标后 SAM 自动收紧到紧凑外接矩形并**直接弹类别选择器**（无需先按 `Enter` 采纳），归入 `bbox` 工具单位（仅启用矩形框时 Magic Box 仍可见，而智能点/框/示例会隐藏）。

<DocsVideo
  src="/media/ai/assisted-annotation.mp4"
  poster="/media/ai/assisted-annotation-poster.webp"
  alt="Magic Box 粗框真实车辆后由 SAM3 收紧，人工确认正确类别并保存"
/>

### Exemplar 示例

拖框圈出 1 个示例实例召回全图相似目标，进入迭代会话：继续拖框加正示例、**`Alt + 拖框`** 加负示例（若模型支持，如 SAM3 PCS；YOLOE 仅多正框）、滑块实时调阈值、叠加文本概念。与智能点/框不同，Exemplar 多候选代表**多个实例**，接受一条后保留其余候选。支持「框 / 掩膜 / 框与掩膜」三选一（成对返回时可分别采纳）。

<DocsVideo
  src="/media/sam/exemplar.mp4"
  poster="/media/sam/exemplar-poster.webp"
  alt="Exemplar 框选真实车辆并返回全图相似候选"
/>

## 候选确认、原生 Mask 与精修

- **快捷键**：`Tab` / `Shift+Tab` 切候选，`Enter` 接受并选类，`Esc` 取消会话；重叠原生 Mask 候选可用 **`Ctrl/⌘ + 点击`** 非透明像素切换；按 **`R`** 直接转进[Mask 像素编辑器](./mask-brush)精修 polygon 候选。
- **原生 Mask 输出前提**：须所选模型声明 Mask 输出 + 项目开启原生 Raster Mask + `region` 可写（不满足置灰不静默降级）。原生候选仅存于当前会话，切题/切帧/切模型/切输出形态即释放；接受时幂等重试不重复建标，原图或凭据变化会拒绝写入。

## 参数、文本提示与多后端路由 {#交互后端选择多后端}

- **文本「找全图」**：在「单图 AI」面板输入英文短语，多类用 `.`（空格+点+空格，如 `car . truck`）分隔；输出形态按「本会话 → 账号记忆 → 项目 `type_key` 智能默认」解析。
- **参数与变体持久化**：阈值/容差（`box_threshold`/`text_threshold`/`score_threshold`/`simplify_tolerance`）按「个人 + 后端」记忆；模型档位（变体）由管理员存为项目该后端默认变体。
- **常用参数主区与「模型与参数」分区**：若所选模型在 `/setup` 参数描述中声明了 `x-ui-scope` / `x-ui-placement: "primary"` / `x-ui-widget`（如 SAM3 交互分割的轮廓简化容差），对应参数会在适用工具（智能点/智能框/智能笔迹/Exemplar）的快捷主区直接呈现，其余参数仍收拢在「模型与参数」下。未声明提示的插件与 Exemplar 独立置信度滑块均保持原样，切换工具或只编辑其中一区不会清空另一区的已保存参数。
- **多交互后端路由**：只要项目**任一**已启用交互服务支持某 prompt，该工具即亮；多服务支持同一 prompt 时可在「模型与参数 → 推理引擎」切换并按 `user × project` 记忆首选，不支持时按「首选 → 项目默认 → 注册序」回退。批量线与交互线完全独立路由。
- **模型 vs 变体**：模型是同一服务暴露的不同任务条目，变体是同一模型的不同权重档位（如 SAM2-L/B）。输出与项目配置不匹配时显示非阻断警告（如缺 `text` 属性会导致 OCR 文本丢失）。

## 排障速查

- **工具置灰 / 无工具栏**：检查三层条件——项目「交互式 AI 工具」总开关、是否有已启用交互服务声明对应 `supported_prompts`、产出几何所属工具单位是否启用；状态灯红表示 `/setup` 失败。
- **首次点击慢**：首轮运行 image encoder 约 1.6–3 秒，命中 LRU 缓存后 < 50ms。
