---
audience: [annotator]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# 折线标注（Polyline）

开放不闭合顶点序列（最少 2 点、无填充、无自交检测），适用于车道线、河流、管线等线性目标。

<DocsVideo
  src="/media/polyline/draw.mp4"
  poster="/media/polyline/draw-poster.webp"
  alt="沿线性目标逐点绘制折线并按 Enter 结束"
  caption="逐点绘制折线，按 Enter 或双击结束并选类。"
/>

## 快捷键、吸附与编辑

- **激活陷阱**：在图片工作台**无选中状态**按 `L` 激活折线（有选中时 `L` 是锁定）；视频工作台 `L` 为播放快进，折线无快捷键。
- **绘制**：依次落点（≥ 2 点），`Enter` / 双击结束，`Backspace` 撤上一点，`Esc` 取消；8px 内自动吸附可见多边形顶点/边，按住 `Alt` 临时关闭。
- **编辑**：选中后拖顶点改形状、拖主体平移、`Alt + 单击边` 插点、`Shift + 单击顶点` 删点（≤ 2 点时拒绝）。

## 数据与导出边界

几何存 `{"type": "polyline", "points": [[x1, y1], ...]}`（归一化坐标，无 `holes`）。**仅 `native_json` 保留折线**，`coco` 与 `yolo` 导出均跳过。
