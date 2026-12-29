---
title: YOLO 导入适配
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# YOLO 导入适配

平台已将 22 个内置格式目标归并为 **11 个内置格式家族**（见 [ADR-0218](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0218-format-adapter-unified-registry-and-v2-protocol.md)）。其中 YOLO 家族在插件市场以 `yolo` 统一治理，旗下包含 `yolo-det`、`yolo-obb`、`yolo-seg`、`yolo-frames-det`、`yolo-frames-seg` 等具体变体（`yolo-det` 与 `yolo-seg` 受在线学习 `training:ultralytics-yolo` 硬依赖保护，整组禁止停用）。

图像 YOLO 导入现同时覆盖**标注导入**与**预测导入**：

- **标注导入与预测导入变体目标**：统一通过描述符驱动的显式格式目标 `yolo-det`、`yolo-obb`、`yolo-seg` 导入图像检测、旋转框与分割 ZIP 包（向导在显式变体可用时自动隐藏旧 `yolo` 别名）。
- **兼容预测导入入口**：保留 `POST /api/v1/projects/{project_id}/predictions/import?format=yolo&yolo_variant=det|obb|seg`（multipart `file` 为 zip 包；预测导入写入 `predictions.source='external_import'`）。

## 包结构

导入器不要求固定根目录，但会读取：

- `classes.txt`：每行一个类别，行号就是 YOLO class index。
- `data.yaml` / `data.yml`：支持 `names: [car, truck]`、`names: {0: car, 1: truck}`、缩进列表和缩进 map。
- `*.txt` label 文件：跳过 `classes.txt`、隐藏文件和 `*.attrs.json`。

类别文件缺失时，导入器回退项目 `tool_bindings` 派生出的类别顺序。若类别名不属于项目类别，当前行进入 `errors[]`。

## Task 匹配

YOLO label 文件没有 task id，所以按 label 文件 stem 匹配 task 的图片路径 stem：

- `labels/img_001.txt` → `img_001.jpg/png/...`
- `labels/animals/cat/001.txt` → `animals/cat/001.jpg/png/...`
- `<project>/<dataset>/labels/animals/cat/001.txt` 会先剥掉最后一个 `labels/` 前缀，再匹配 `animals/cat/001`

纯叶子 stem 可能跨目录或跨扩展名命中多条 task。此时导入器返回 `ambiguous task file stem`，不会猜测。

## 几何转换

| Variant | YOLO 行               | 内部 geometry               |
| ------- | --------------------- | --------------------------- |
| `det`   | `cls cx cy w h`       | `bbox`                      |
| `seg`   | `cls x1 y1 x2 y2 ...` | `polygon`                   |
| `obb`   | `cls x1 y1 ... x4 y4` | `rotated_bbox` 或 `polygon` |

所有坐标必须是归一化 `[0,1]`。`obb` 会先把四角乘以 `DatasetItem.width/height` 进入像素空间，再按导出端同一角点顺序还原 `{cx, cy, w, h, angle}`；四角不满足矩形约束时保留为 polygon，避免错误角度污染训练数据。

## 写入粒度

每个非空 label 文件写一条 Prediction，文件内多行合并到该行的 `result[]`。空 label 文件是 no-op，用于兼容平台导出的空标签文件。

## 与受控实例分割回流的区别

本页的 `yolo_variant=seg` 导入的是 YOLO 文本多边形，每行转换为内部 `polygon`，不提供原始逐像素掩码。它不能替代受控 `yolo11n-seg` 的实例掩码输出，也不能用于无损保存孔洞和同一实例的断连部件。

平台训练模型回流走 `/managed-models` 安装与固定身份推理，分割权威结果为原图逐实例 canonical COCO RLE，内部使用 `raster_mask` 内容引用。正式逐样本评估直接比较冻结掩码像素；旧多边形真值则显式按固定规则栅格化。接口、运行时收据和任务隔离约束见 [Inference Protocol v2](/plugins/protocols/inference-v2)，人工采纳、修正、审核和下一轮冻结见[模型回流与默认预标](/user-guide/online-learning/models)。
