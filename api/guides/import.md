---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 外部预测导入端点

将外部模型结果导入为待审预测（`source='external_import'`，不建正式标注；正式标注导入走 `POST /api/v1/projects/{project_id}/annotations/import`）。权限：项目 owner 或 `super_admin`。

## 端点与参数

```http
POST /api/v1/projects/{project_id}/predictions/import?format=native_json&dry_run=false
Content-Type: multipart/form-data
```

| 参数 | 位置 | 取值与语义 |
| --- | --- | --- |
| `format` / `yolo_variant` | query | 经统一格式适配器注册表解析：除 `native_json`（默认）\| `coco` \| 历史 `yolo`（配合 `yolo_variant=det\|obb\|seg`）外，图像项目可直接传 `yolo-det` / `yolo-obb` / `yolo-seg` 或已启用外部格式适配器 ID |
| `dry_run` | query | `true` 走全量校验不落库（不建作业、不写审计） |
| `file` | form | 必填；原生 JSON / COCO 可重复提交多个 `file`；YOLO 为 zip 包 |
| `overwrite_existing` | form | 默认 **`true`**（按 task 清旧 `external_import`，不动 `ml_backend`；多文件同次上传共享一次 purge）；`false` 追加 |
| `model_version` / `image_width` & `image_height` | form | 缺失 `model_version` 兜底；COCO 图片缺尺寸时成对兜底（图片自带优先） |

- **响应与事务**：返回 `{imported, skipped, errors[], dry_run}`。单原生 JSON 语法/版本/结构错返 `422`（不回显原值）；多文件共享单事务，普通文件/条目错记 `errors[]` 继续，Mask 存储冲突/不可用（`409`/`503`）或未预期异常回滚整批（见[导入外部预测](./predictions#导入外部预测)）。正式导入写 `predictions.import` 审计（含 `job_id`）。

## 原生 JSON 格式 {#aap-json-格式}

新文件使用 `schema_version: "2.0"`、`format: "yoao"`、`exported_from.platform: "yoao"`（兼容读取历史 `1.x`）。同一文件可同时含 `predictions[]` 与 `annotations[]`，各入口只读对应数组，均经 `mask_objects` 恢复 Mask。完整结构见[原生交换格式](../../user-guide/reference/export-formats#aap-json-1-5-无损)。

- **`shapes[]` 与工具约束**：与 `geometry` 并存时以 `shapes[]` 为准合并至单条 Prediction；同条内各 shape **必须属同一工具单位**（禁混 bbox / region / polyline）。
- **支持几何**：图片支持 `bbox`、`polygon`、`multi_polygon`、`polyline`、`rotated_bbox`（`{cx, cy, w, h, angle}`）、`keypoint`（`{points:[{x,y,v}]}`，`v` 为 0/1/2）；视频块必声明 `media_type: "video"`，支持 `video_bbox` / `video_track_{bbox,polygon,polyline,mask}`（校验 `frame_count` 与关键帧严格递增，外部 `source` 归一为 `prediction`）。
- **`task_match`**：优先全局唯一 `display_id`（强校验同 `project_id`防跨项目），其次项目内 `file_path`。

## COCO Detection 与 YOLO zip

- **COCO**：需 `images[]` + `annotations[]` + `categories[]`；支持 bbox、polygon 与 uncompressed RLE segmentation（RLE 先落内容层成 `raster_mask`，非法不降级 bbox）；按 `images[].file_name` 匹配 `task.file_path`，`score` 映射 `confidence`。
- **YOLO zip**（`format=yolo-det|yolo-obb|yolo-seg` 或兼容写法 `format=yolo&yolo_variant=det|obb|seg`，同样支持经 `mask-formats/imports` 导入标注或预测）：需 `classes.txt`/`data.yaml`（缺则回退项目类别顺序）+ 归一化 `[0,1]` `.txt`：
  - `det`：`<cls> <cx> <cy> <w> <h>` → `bbox`
  - `obb`：`<cls> <x1> <y1> ... <x4> <y4>` → `rotated_bbox`（非矩形降级 `polygon`；强依赖 `DatasetItem.width/height`）
  - `seg`：`<cls> <x1> <y1> ...` → `polygon`
  - 匹配按相对 stem（如 `labels/animals/cat/001.txt` → `animals/cat/001.*`），多目录/扩展名歧义记 `errors[]` 不猜测。
