---
audience: [admin, superadmin]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# 点云数据集的 lidar 坐标系约定

若 3D 工作台 BEV 俯视下车头不朝屏幕上方，或新画框 `yaw=0` 朝向与车身错位，通常是数据集坐标系与平台内部约定不一致。

## 平台约定与常见数据源对照

平台内部 3D 几何统一使用 **ISO 8855 / SAE J670** 右手系（**+X 车头 / +Y 车左 / +Z 天**，Autoware / nuScenes / Waymo / ROS REP-103 默认即此）。

| 数据来源 | 坐标系约定 | 对应 `axis_convention` |
| --- | --- | --- |
| ISO 8855 / ROS REP-103 | +X 前 / +Y 左 / +Z 上 | `iso_8855`（默认）/ `ros_rep103` |
| KITTI / OpenCV 相机系 | +X 右 / +Y 下 / +Z 前 | `kitti_camera` / `opencv_camera` |
| Apollo / Velodyne 原始系 | +X 右 / +Y 前 / +Z 上 | `apollo` / `y_forward` |
| SUSTechPOINTS 示例数据 | +X 车左 / +Y 车后 / +Z 天 | `sustechpoints_demo` |
| 无法归一化的特殊数据 | 不做自动旋转 | `raw` |

平台采用**加载侧归一化**：前端按声明的 `axis_convention` 实时旋转点云与相机外参到 ISO 8855，**不改写原始 PCD 或标定文件**。导出原生 JSON 时可通过 `axis_frame=source` 反向还原到数据源坐标系（KITTI 3D 始终输出 KITTI camera 坐标，不受 `axis_frame` 影响）。

## 自动检测与手动核查

- **自动检测**：数据集详情的「自动检测」（`POST /datasets/{id}/sniff-axis-convention`）优先比对 front 相机外参光轴方向，返回 `best`、`score`（0–1）、`candidates`、`per_camera` 与多相机一致度 `agreement`；无 front 相机时对全相机投票且置信度打 `0.75` 折。`score` 或 `agreement` 低时需人工核查。
- **手动核查**：查看 `calib/camera/front.json` 中 4×4 行主序外参第 3 行前两项 `(e8, e9)`（front 相机光轴水平投影）：
  - `(1, 0)` → `iso_8855`
  - `(0, 1)` → `apollo` / `y_forward`
  - `(0, -1)` → `sustechpoints_demo`

## 修改约定与历史标注保护

- 修改已关联项目的数据集 `axis_convention` 仅影响显示，**不会批量改写已保存的 3D 几何**。
- 无 `convention_at_create` 记录的旧 3D 框按 ISO 解释；新框与点云分割会记录创建时的坐标系。若某 3D 框的创建约定与当前数据集约定不一致，工作台顶部会提示告警，可选中单个框执行「按当前约定重投影选中框」（仅作用于当前选中框，不做批量改写）。
