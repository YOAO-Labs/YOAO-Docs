---
title: 点云（LiDAR）导出格式
audience: [dev, ml_engineer]
type: reference
status: stable
last_reviewed: 2026-12-14
---

# 点云（LiDAR）导出格式

LiDAR 项目支持五种纯序列化导出目标，其中 `nuscenes` 仅接受由真实 nuScenes 表与媒体完整导入的场景：

| 目标               | 用途                           | 坐标系                       |
| ------------------ | ------------------------------ | ---------------------------- |
| `native_json`      | 平台原生无损 JSON（含 3D/2D 多模态成员、独立相机轨迹与标定修订） | API `axis_frame` 参数指定    |
| `coco-multicamera` | 多相机持久化 2D 矢量 COCO 数据集（`multicamera-coco-v2`） | 图像像素坐标系               |
| `kitti`            | KITTI 3D 检测标签              | 所选 KITTI 相机坐标系        |
| `nuscenes`         | nuScenes 关键帧 13 张关系表    | 全局 nuScenes 坐标系         |
| `pointmask`        | 逐点语义分割标签               | 点云点索引顺序               |

<span id="common-package-files" aria-hidden="true"></span>

## 通用导出包文件结构

导出包不内嵌原始点云或图像字节，仅含标注与下载清单（多目标导出各自置于 `{target}/` 下）：

| 文件路径                          | 内容                                  |
| --------------------------------- | ------------------------------------- |
| `classes.txt`                     | 项目类别列表                          |
| `attribute_schema.json`           | 项目属性 Schema（勾选导出属性时生成） |
| `images_manifest.json`            | 相机图像预签名 URL 清单               |
| `pointclouds_manifest.json`       | 主点云预签名 URL 清单                 |
| `fetch_images.py`                 | 批量拉取相机图至 `images/`            |
| `fetch_pointclouds.py`            | 批量拉取点云至 `velodyne/`            |
| `calib_raw/<camera>/<frame>.json` | 原始 `SensorCalibration`              |

<span id="kitti-3d" aria-hidden="true"></span>

## KITTI 3D 格式（`kitti`）

输出 `label_2/<frame>.txt`（标准 15 字段：`type truncated occluded alpha x1 y1 x2 y2 h w l x y z ry`）、`calib/<frame>.txt`、`calib_raw/<camera>/<frame>.json`、`export_report.json`。

- **参数与预检**：必须传 `{"lidar":{"kitti_camera_role":"camera_front"}}`。API 受理前与 Worker 打包前均校验主点云、可信 `axis_convention`、所选相机、有限行主序标定与正数图像宽高，不通过返回 `HTTP 409`。
- **坐标变换**：ISO 8855（`+X` 前、`+Y` 左、`+Z` 上）八角点经 `R_norm^T` → `extrinsic` → 可选 `rect` → `intrinsic` 投影并裁剪至图像边界；`truncated` 为裁剪损失比例，`location` 为矫正相机系底面中心，`alpha = rotation_y - atan2(x, z)`。
- **人工 2D 框优先与标定输出**：同 `SceneTrack` 下存在有效人工 2D 框时优先采用（3D 尺寸/位置/朝向仍取自 3D 成员；`export_report.json` 分列 `manual_bbox_count` 与 `derived_bbox_count`）。可见性映射 `visible=0`、`occluded=1`、`truncated=0`、`unknown=3`。背面/视野外目标剔除并记原因；`calib/<frame>.txt` 始终输出真实 `P2`/`R0_rect`/`Tr_velo_to_cam`，无单位阵回退。

<span id="multi-camera-coco" aria-hidden="true"></span>

## 多相机 COCO 格式（`coco-multicamera`）

契约标识为 `aap.contract = "multicamera-coco-v2"`（`info.version = "2"`），导出已保存或跨帧插值生成的全部 6 类相机 2D 矢量标注（`bbox`、`polygon` / `multi_polygon` 输出像素 `segmentation`、`keypoint` 输出 `keypoints` + `num_keypoints`、`rotated_bbox` 与 `polyline` 输出紧致 `bbox` 及扩展几何并附 `yoao_geometry_type`），覆盖 3D 关联相机成员与相机独立 2D 对象/轨迹（绝不从 3D 实时投影派生缺失 2D 标签；无 2D 标注的关联相机图留作负样本），输出 `annotations.json`、`media_manifest.json`、`fetch_media.py`、`export_report.json`、`README.md`。

- **路径、标定状态与溯源**：`file_name = images/{sensor_role}/{task_uuid}/{source_basename}`；整数 ID 确定性派生并做 JS 安全整数冲突检测。未标定相机的 2D 标注标记 `relation_status="uncalibrated"`（`calibration_stale=null`）；已标定相机按标定摘要比对标记 `relation_status="current"` 或 `"stale"` 并保留独立 2D 真值；`scene_track_id` 与 `track_id` 在单帧独立 2D 对象上可为 `null`。`fetch_media.py` 拒不安全/重复路径，校验 SHA-256 后原子落盘。
- **预检与配额**：须满足任务非空、每任务至少一相机、角色唯一绑定、尺寸与 2D 几何合法、类别存在于项目工具绑定，且已关联 `scene_track_id` 的记录身份闭合（KITTI 导出侧在读取 3D 关联成员时显式筛选 `annotation_type="bbox"`）。上限：**20,000 图像、100,000 条相机 2D 标注、20 GiB 总媒体、256 MiB 单图**。

<span id="nuscenes-json" aria-hidden="true"></span>

## nuScenes JSON 格式（`nuscenes`）

在 `v1.0-aap/` 输出 13 张关系表 + `media_manifest.json` + `fetch_nuscenes_media.py` + `README.md`（仅引用原始 `.pcd.bin`/图像/地图，绝不以转换 PCD 冒充）。

- **严格预检**：须真实 nuScenes `--frame ego` 导入、完整 `0..nbr_samples-1` 序列、双向链表闭合、全传感器引用完整、标定摘要未篡改且对象实际大小与 SHA-256 一致；残缺场景在创建作业前拒绝。
- **坐标与 Devkit 兼容**：重建确定性 token 与 `prev`/`next` 链表、ego 3D 框还原至全局坐标、`[l, w, h]` → `[w, l, h]`、基于 ego PCD 实时计 `num_lidar_pts`；拉取媒体后可由官方 `nuscenes-devkit` 直接加载（自定义类别不自动映射官方本体）。

<span id="point-mask" aria-hidden="true"></span>

## 逐点语义掩码格式（`pointmask`）

输出 `segmentation/<frame>.label`（小端序 `uint32` 数组，索引 `i` 对应第 `i` 个点类别 ID，`0` 为背景、类别从 `1` 起）与 `category_map.json`。

::: warning 点序严格绑定
`.label` 仅保证与同包 `pointclouds_manifest.json` 引用的点云文件点序一致，不可混用非同源点云。
:::

<span id="target-validation" aria-hidden="true"></span>

## 导出目标校验与同名区分

支持标识符：`native_json`、`coco-multicamera`、`kitti`、`nuscenes`、`pointmask`。`kitti` 在视频项目与点云项目走不同序列化器：

| `data_type` | `kitti` 含义        |
| ----------- | ------------------- |
| `video`     | KITTI 2D 多目标追踪 |
| `lidar`     | KITTI 3D 目标检测   |
