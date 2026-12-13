---
title: Scene 与帧索引
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-14
---

# Scene + frame_index（跨 task 帧序列地基）

单 task 内时序（整段 mp4）由 `VideoFrameIndex` 承载；跨 task 时序（抽帧图像序列、多段 mp4 片段、3D 点云逐帧）统一由 `scenes` 表 + `dataset_items.(scene_id, frame_index)` 建模，避免按文件名排序导致不同 scene 首尾误连。

## 数据模型

- **`scenes`**：`id`、`display_id`（`SCN-N`）、`dataset_id`（CASCADE）、`name`（`(dataset_id, name)` 唯一）、`source_format`（`sustechpoints`/`nuscenes`/`inferred`）、`source_metadata`、`created_by`。
- **`dataset_items` 时序字段**：`scene_id`（SET NULL，兼容历史 NULL）、`frame_index`（非唯一，索引 `idx_dataset_items_scene_frame(scene_id, frame_index)` 允许多模态同帧多相机共享与 `calib` 的 `frame_index=NULL`）。2D 通过 `Task.dataset_item_id` 关联，3D 通过 `TaskDatasetItemLink(role="primary_lidar")` 关联。
- **声明口径**：`Project.scene_mode` 为创建时显式选择；`Dataset.is_temporal` 仅用于导入期早失败（无 scene 即报错）；项目关联按实时派生的 `has_scenes = EXISTS(scenes)` 校验。
- **`scene_frame_poses`**：`(scene_id, frame_index)` 唯一，`timestamp_us`、`ego_translation [x,y,z]`、`ego_rotation [w,x,y,z]`（原始 `ego → global`，仅同 scene 内可比；缺位姿自动降级为纯 ego 系不报错）。

## API 契约

- **`GET /api/v1/tasks/{task_id}/scene-timeline`**：通过 `yoao_labeling_v1.scene_read_query` 的 `timeline_annotation_summaries` 返回单窗最多 200 帧摘要（含全量活跃标注的逐帧 `class_counts` 及多模态逐相机 2D 计数 `camera_annotation_counts`，覆盖已成轨与单帧标注）及轨迹首末/关键帧区间（含 `owner_sensor_role`），驱动 3D、相机 2D 与图片场景的 `PlaybackTimeline` 总览、类别、相机 2D 密度与轨迹分轨。
- **`GET /api/v1/tasks/{task_id}/neighbors?k=1..20`**：返回 `scene_id`/`scene_name`/`frame_index`/`scene_total_frames` 与按距当前帧由近到远排序的 `prev[]`/`next[]`（无 `scene_id` 返空数组；`scene_id` 非空但 `frame_index` 为 NULL 返 `409`）。
- **`GET/PATCH /api/v1/scenes[/{id}]`**：支持列表/单条读取及 `name`/`source_format`/`source_metadata` 部分更新（同名冲突返 `409`）。
- **`POST /api/v1/datasets/{id}/scenes/backfill?mode=auto&dry_run=false`**：执行 `scene_inference`（`single` / `per_subdirectory` / `auto`）。
- **`GET /api/v1/datasets?has_scenes=true|false`** 与 **`POST /api/v1/datasets/{id}/link`**：关联强制校验媒体类型（`point_cloud ↔ lidar`）且 `project.scene_mode == has_scenes`（不匹配返 `422`）。
- **`GET /api/v1/tasks/{id}/point-cloud/manifest`**：经 `application/point_cloud_manifest.py` 组合 Labeling 链接与 Assets 公开事实，透出 scene 元信息与 `ego_pose`。
- **`GET /api/v1/scenes/{id}/trajectory`**：按 `frame_index` 升序返回位姿序列；写入由 `import_nuscenes_scene.py` / `scripts/backfill_frame_poses.py` 调用 `AssetsSpatialGateway.upsert_poses`。

## `scene_inference` 推断与历史 Backfill

由 `app.modules.assets_catalog.spatial_workflow.SpatialWorkflow.backfill_scenes` 复用纯函数 `yoao_storage_gateway.{frame_layout,scene_layout}`：

- **模式**：`single`（整数据集 1 个 scene，名取 `dataset.name`）；`per_subdirectory`（按 `dataset_name` 后首段目录分组）；`auto`（顶层全属 `{lidar,camera,calib,image,video,images,videos}` 走 `single`，否则 `per_subdirectory`）。ZIP 使用 `metadata.source_ingest.relpath` 避免把 publication UUID 误判为 scene 名。
- **帧序号**：点云按 `frame_stem` 自然排序赋 `0..N-1`，同帧相机共享 `frame_index`，`calib` 仅写 `scene_id`；非点云按 `file_name` 自然排序。
- **保护**：已有 scene 跳过（幂等）；部分 item 已有 `scene_id` 跳过并记 `"partial migration"`；推断超 `100` 个 scene 抛 `ValueError`。

```bash
cd apps/api
PYTHONPATH=. uv run python scripts/backfill_scenes.py --dataset-id <uuid>
PYTHONPATH=. uv run python scripts/backfill_scenes.py --all-missing --dry-run
```

## 运动补偿、跨帧交互与分包调度

- **运动补偿与插值（`services/ego_transform.py`，Euler XYZ 与 Three.js 一致）**：`propagate`/`propagate-batch`、`interpolate-range` 与 `cross-frame-jobs` 均支持多模态 `sensor_scope`（`primary` / `camera` / `all`）与 `sensor_role`；3D `box_3d` 在双帧均有 pose 时经 `ego_to_world → world_to_ego` 补偿静止框，区间插值在世界系线性插值中心/尺寸 + `slerp` 朝向（2D 支持 `bbox` 线性、`rotated_bbox` 最短弧角与 `keypoint` 逐槽线性）生成 `source="interpolated"` / `temporal_role="derived"`；前端 `stages/three-d/geometry/egoAlign.ts` 经 `inv(T_cur) @ T_nbr` 对齐邻帧参考框。`point_mask_3d`、`polyline` 与 `raster_mask` 不支持跨帧。
- **前端消费**：`useFrameNeighbors` + `useNeighborAnnotations` 渲染只读邻帧框（3D 经 `egoAlign` 对齐，2D 图片场景经 Konva 非监听幽灵图层渲染）；3D 与 2D 图片场景统一用 `Shift+←/→` 跨帧延续、`Alt+方向键` / `Alt+Shift+方向键` 细/粗微调。
- **连续派题与按 Scene 分包**：`Project.prefer_same_scene_continuation` 在 `scene_continuation_window_min`（默认 30m）内优先派同 scene 更大 `frame_index` 首个可分配任务；`BatchService.split(strategy="by_scene")` 按 5000 条分块查询 `resolve_task_scene_frames` 分组建批并写 `sequence_order = frame_index`。

## 相关文档

- [Scene Track 与轨迹生命周期](./scene-track-lifecycle) · [标注模块 · 跨帧 propagate 与插值](./annotation-module#跨帧-propagate-与插值3d-时序) · [任务模块](./task-module) · [调度与任务派发](./scheduler-and-task-dispatch)
