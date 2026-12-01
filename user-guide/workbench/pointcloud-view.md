---
audience: [annotator]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# 点云视图与上色

![nuScenes 激光雷达与六相机环视任务工作台](../images/workbench/pointcloud-real-scene.png)

> 示例画面使用 nuScenes / Motional 六相机公开样例（按 [nuScenes 使用条款](https://www.nuscenes.org/terms-of-use)保留署名）。3D 框绘制与编辑见[3D 立体框标注](./3d-box)。

## 原件核验、视角与布局 {#面板布局与切帧}

<DocsVideo
  src="/media/pointcloud/orbit.mp4"
  poster="/media/pointcloud/orbit-poster.webp"
  alt="拖动主 3D 视图平滑旋转点云并在新视角稳定停留"
/>

<DocsVideo
  src="/media/pointcloud/panel-layout.mp4"
  poster="/media/pointcloud/panel-layout-poster.webp"
  alt="选中 3D 框后整体调整三视图与六路相机面板，并切换到相邻点云帧"
/>

- **原件边界**：点云与各路相机独立核验（单原件上限 **512 MiB**），单路失败保留其余相机；同 Scene 切帧保留已就绪点云至新帧完成再一次替换（先显高度色，相机就绪后再切 RGB），高速连续切帧只处理首末帧并取消过期预取。
- **视角记忆**：同 Scene 相邻帧切换**自动保留**相机位姿与 orbit/BEV 模式；跨 Scene 须在设置开启「持久化 3D 视角」才沿用。
- **三种工作方式**（顶部「布局」菜单）：`框体精修`（显三视图、藏相机）、`传感器融合`（显相机、藏三视图）、`点级分割`（全藏），均不切换当前标注工具。

## Scene 时间轴、跨帧传播与轨迹生命周期

- **只读播放预览**：支持 `1 / 2 / 4 fps`（默认 2 fps，慢加载降速不跳帧）；播放中仅可旋转/缩放视角，暂停后等编辑锁恢复才可编辑；单帧超 15 秒自动暂停。
- **批量传播任务**：跨帧任务中心支持「已选框 / 当前帧全部框」向前/向后批量传播，单任务上限 **100 逻辑帧 / 500 源框**；目标帧已有同 `track_id` 跳过不覆盖；源框中途被改删时后续帧标为过期停写。
- **轨迹生命周期**（拆分 / 合并 / 标记缺席 / 恢复出现 / 终止轨迹）：均须先「预览影响」核对后确认（涉及人工关键帧须额外确认）；单次上限 **5,000** 活跃成员；确认前任一成员变动/锁定/失权即拒交；提交后只要无后续修改可在面板历史精准撤销。

## 相机面板 {#相机面板}

- 相机按**整组**切换「悬浮显示」（按物理朝向贴边，双击标题归位）或「全部相机停靠」（单组件图库，宽列自动网格）；不支持部分停靠部分悬浮。
- 无标定相机仍看图但无投影线框；放大单路相机可种框、改标定与编辑持久化 2D 框（`Esc` 关闭），详见[点云跨模态联动](./pointcloud-projection)。

## 相机 RGB 上色、深度热力与 WebGPU

<DocsVideo
  src="/media/pointcloud/controls.mp4"
  poster="/media/pointcloud/controls-poster.webp"
  alt="切换点云相机上色、调整点大小，并开启相机图深度提示"
/>

- **相机 RGB 上色**：逐点投影采样并自动按 **10 cm 容差 z-test** 剔除被前景遮挡的背景点（防背景墙被前景车辆染色），无标定点回退高度色带；对比度/亮度/Gamma 仅重映射已采样 RGB 不重载点云。
- **深度热力图**：「深度提示」在相机图叠深度热力（近红远蓝）与悬停深度读数。
- **WebGPU 实验渲染器**（默认关闭，切换后需刷新）：状态栏显示实际后端（`WebGPU` / `WebGL2 fallback` / `Legacy WebGL2`）；`WebGL2 fallback` 表示浏览器缺可用 WebGPU adapter，不代表服务器无显卡。初始化失败或设备丢失自动回落 Legacy 不丢数据。
