---
audience: [project_admin, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-17
---

# 外部预测导入 / 导出

将外部模型或离线脚本生成的预测导入已有项目任务，作为**待审候选**（`source='external_import'`，`ml_backend_id=null`）供工作台复核采纳。导入原始图片请看[导入图像与托管数据](./import-images)，平台模型服务自动预标请看[AI 预标注](../projects/ai-preannotate)。

<DocsVideo
  src="/media/ai/prediction-import.mp4"
  poster="/media/ai/prediction-import-poster.webp"
  alt="导入与真实车辆对齐的预测结果，在工作台检查候选并采纳为正式标注"
  caption="外部预测导入后作为待审候选呈现，不覆盖人工标注，须在工作台采纳后成为正式 Annotation。"
/>

## 入口差异与预览门禁

- **入口与模态**：项目菜单、`/ai-pre/failures` 与 `/projects/:id/preannotate/failures` 的「导入预测」均**不要求项目已绑定模型服务**，支持图片、视频及 3D 点云/多模态项目；AI 预标执行页仅对已启用模型服务的图片/视频项目开放推理。
- **先预检后写入**：向导先跑 `dry_run` 返回写入/跳过/错误明细，仅当「将写入 > 0」时才可确认。JSON 支持一次多选同批导入（YOLO 限单 ZIP）。
- **默认模型版本优先级**：原生 JSON 优先取每条预测自身的 `model_version`，缺失时回退向导默认值；COCO / YOLO 统一用向导默认值（可留空）。

## 支持的三种输入格式

### 原生 JSON {#aap-json-平台无损}

- **仅读取 `predictions[]`**：同文件含 `annotations[]` 时向导会忽略它们（若仅含正式标注，预览显示写入 0，导入正式标注请用 `yoao annotations import`）。
- **版本与身份**：新文件用 `schema_version: "2.0"` 与 `format: "yoao"`；历史 `1.x` 原样读取，勿手工改写为 `yoao`。
- **任务匹配**：`task_match` 必须提供 `display_id`（全局唯一最稳）或 `file_path`（自动吸收 dataset 名前缀）；两者全缺则跳过。
- **几何与视频边界**：图片支持 `bbox`/`polygon`/`multi_polygon`/`polyline`/`rotated_bbox`/`keypoint`；视频需声明 `media_type: "video"` 且源视频帧数已解析完成（支持 `video_bbox` 及 `video_track_*`，Mask 正文放 `mask_objects`）。同条预测可用 `shapes[]` 合并多个 shape（优先于单 `geometry`），但必须同属 `bbox`、`region` 或 `polyline` 之一，不可混用。坐标归一化 `[0, 1]`，完整 schema 见[导出格式 · 原生 JSON](../reference/export-formats#aap-json-1-5-无损)。

### COCO Detection

标准 `images[]` + `annotations[]` + `categories[]`（像素坐标 `[x, y, w, h]`），按 `image.file_name` 匹配 `task.file_path`。若 `images[i]` 缺 `width`/`height`，须在向导同时填写正整数全局默认宽高（文件内尺寸优先）。

### YOLO（ZIP）

选择 YOLO 后，在「格式变体」中指定检测、旋转框或分割。API 可分别使用 `yolo-det`、`yolo-obb`、`yolo-seg`。已有的 `format=yolo` 与 `yolo_variant` 组合继续生效。

- 包内须含 `classes.txt` 或 `data.yaml`（`names`），都缺且项目无回退类别序时整包报错；空 `.txt` 表示该图无预测。
- 按去除了 `labels/` 前缀和扩展名的文件 stem 匹配任务；同名跨目录/跨扩展名歧义不自动猜测，直接报预览错误。
- **变体与 OBB 专项**：`det`（`cls cx cy w h`）→ `bbox`；`seg`（`cls x1 y1 ...` ≥3 点）→ `polygon`；`obb`（`cls x1 y1 ... x4 y4`）→ 须匹配任务的 `dataset_item` 有有效像素 `width/height` 才可还原 `rotated_bbox`（否则跳过），四角非矩形（容差约 3%）自动降级为 `polygon`。

## 替换开关与回滚陷阱

- **Web 默认替换 vs CLI 默认追加**：Web 向导默认开启「替换已有外部导入预测」，清除命中任务原有 `source='external_import'` 候选（不区分是否已采纳，**不动模型服务预标和人工标注**）；`yoao predictions import` 默认追加，见[CLI 导入与清理](/sdk/cli#yoao-predictions)。
- **替换清理时机**：原生 JSON、COCO 与 YOLO 均仅在任务至少有一条可写入预测时才清理该任务原有外部导入预测；若文件全部行校验失败，原有外部预测不会被误删。仍建议先核对预览错误再提交。
- **整批回滚边界**：多文件导入时替换清理按 task 去重；遇 Mask 存储冲突/不可用（409/503）或未预期执行异常会回滚整批，不会丢失原外部预测。

## 清理预测 {#清理预测}

可按三种 `source_scope` 批量删除候选（弹窗先 `dry_run` 统计，数量为 0 不可提交）：

- **外部导入预测（`external_import`，默认）**：仅删外部导入候选，无需二次勾选。
- **模型服务预标（`ml_backend`）** / **全部预测（`all`）**：高风险（清理后需重跑模型），需额外勾选确认复选框。
- **安全边界**：任何范围均只删 `predictions` 候选行，**永不删除已采纳的人工标注**。

## 导出标注 / 预测

项目菜单「导出标注数据」走后台异步打包与预检，支持单/多目标打包及原图回源核验；原生 JSON 可同时携带 `predictions[]` 与 `annotations[]`。完整格式规范、目录树与上限见[数据导出格式](../reference/export-formats)。

<DocsVideo
  src="/media/datasets/background-export-download.mp4"
  poster="/media/datasets/background-export-download-poster.webp"
  alt="同时配置 COCO 与 原生 JSON 导出，在后台任务中查看进度并下载完成的 ZIP 产物"
  caption="导出在后台异步执行，完成后核对目标格式与文件数再下载 ZIP 产物。"
/>
