---
audience: [annotator]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# 旋转框标注（OBB）

`W` 激活旋转框工具（图片与暂停的视频帧通用），适用于航拍车辆、船舶、倾斜文本等带朝向目标。

<DocsVideo
  src="/media/workbench/rotated-bbox.mp4"
  poster="/media/workbench/rotated-bbox-poster.webp"
  alt="绘制车辆旋转框并拖动顶部手柄改变角度，再调回贴合车身的方向"
  caption="先拖框定中心与尺寸，再用顶部旋转手柄调角度。"
/>

## 交互规则与约束

- **先画后转**：拖框只生成 `angle=0` 的轴对齐矩形，角度须在选中后拖顶部旋转手柄调整（顺时针，范围 **`[0, 360)` 半开区间**，不含 360°，不受图像长宽比或画布缩放影响）。
- **局部轴缩放与平移**：拖角/边手柄沿旋转框局部轴伸缩（对边固定为锚点）；选择工具 `V` 单选未锁定框后拖主体平移（多选时不可拖）。视频画布按真实旋转区域命中，不把外接矩形空角当作框内。

## 数据语义与导入导出边界

- 几何存为 `{cx, cy, w, h, angle}`（`cx/cy/w/h` 归一化 `[0, 1]`，`angle ∈ [0, 360)`）；视频单帧为 `video_rotated_bbox`（加 `frame_index`）。
- **导出**：`yolo-obb` 在像素空间旋转四角后再归一化；**不进 COCO**（导出跳过）；`native_json` / `video_json` 原样保真；视频逐帧检测/分割/跟踪格式不支持 OBB（预检阻断）。
- **导入外部预测**：YOLO 导入选 `yolo_variant=obb` 反解回 `{cx, cy, w, h, angle}`（要求样本有像素宽高，非矩形四角降级为 polygon，见[外部预测导入](../datasets/prediction-import-export)）。
