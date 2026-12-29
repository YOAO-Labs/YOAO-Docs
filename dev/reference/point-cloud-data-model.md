---
title: 点云联合标注数据模型
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-14
---

# 点云联合标注 · 后端数据模型

定义「LiDAR 点云 + 多路相机图像」联合标注的核心数据原语、标定版本管理、跨模态 `SceneTrack` 与 3D 质检闭环。

## 概览

| 核心原语                | 落地模型 / Schema                                    | 代码位置                                            |
| ----------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| G1 任务-数据项 1:N 关联 | `TaskDatasetItemLink`                                | `app/db/models/task_dataset_item_link.py`           |
| G2 标定存储与修订历史   | `SensorCalibration`（`DatasetItem.metadata_`）+ 修订表 | `_jsonb_types.py` / `services/pointcloud_import.py` |
| G3 3D 几何类型          | `Box3DGeometry` / `PointMaskGeometry`                | `app/schemas/_jsonb_types.py`                       |
| G4 工具单位与文件类型   | 3D `lidar_box_3d` / `point_mask_3d` + 可选相机 2D 矢量单位；点云扩展名识别 | `constants/toolUnits.ts` / `_jsonb_types.py` / `services/dataset.py` |
| G6 跨模态身份与相机 2D  | `scene_tracks.owner_sensor_role` + 统一 `annotations` 传感器上下文 | 见下文 G6（[ADR-0215](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0215-multimodal-2d-camera-annotation-model.md)） |

## G1 · 多文件关联：`TaskDatasetItemLink`

单帧多传感器任务通过中间表关联 1 份主点云 + N 路相机图，同时保留 `task.dataset_item_id` 指向主点云以兼容列表/导出/缩略图等单数据项消费方：

```text
task_dataset_item_links
  id              uuid  PK
  task_id         uuid  FK→tasks.id          (ON DELETE CASCADE, indexed)
  dataset_item_id uuid  FK→dataset_items.id  (ON DELETE CASCADE, indexed)
  role            str   not null             # primary_lidar | camera_<name>
  sensor_name     str   nullable
  created_at      timestamptz
  UNIQUE (task_id, role)
```

- `role` 开放后缀由应用层 `services/task_dataset_link.py::_validate_role` 校验（`primary_lidar` 或 `camera_*`）；服务入口为 `link_items()` / `get_linked_items()`。

## G2 · 标定当前值与版本历史

当前读模型在相机 `DatasetItem.metadata_["calibration"]`，`sensor_calibration_revisions` 按 `(dataset_item_id, revision)` 追加快照、SHA-256 摘要与操作者：

```python
class SensorCalibration(BaseModel):
    extrinsic: list[float]    # 长度 16，行主序 4x4 雷达到相机外参
    intrinsic: list[float]    # 长度 9，行主序 3x3 相机内参
    rect: list[float] | None  # 长度 16，KITTI 可选矫正矩阵
```

```text
GET   /tasks/{task_id}/point-cloud/cameras/{camera_role}/calibration
PATCH /tasks/{task_id}/point-cloud/cameras/{camera_role}/calibration
```

- 无历史记录时 `GET` 将 `metadata_` 存量标定作虚拟 `revision=1` 返回并在首次修改前物化。
- `PATCH` 须携带预期 `revision` 与 `digest`（冲突返回 409），仅项目 Owner 或超管可调；若相机 `DatasetItem` 跨项目共享，则仅超管可改。
- 标定面板读写原始未做 ISO 轴向转换的真值，前端坐标系归一化仅在派生投影链计算，绝不回写。

## Scene 导入与任务创建流

`application/dataset_task_creation.py` 按 `project.data_type == "lidar"` 分流：

```mermaid
flowchart TD
    Entry["关联项目 / CREATE_TASKS worker"] --> Workflow["DatasetTaskCreationWorkflow"]
    Workflow --> Calibration["pointcloud_import.attach_calibration"]
    Calibration --> Commit["标定独立提交"]
    Commit --> Prepare["prepare_pointcloud_frames：缺场景时推断 single"]
    Prepare --> Group["yoao_storage_gateway.frame_layout：按 scene / stem 分组"]
    Group --> Labeling["LabelingTaskService.create_initial_pointcloud"]
    Labeling --> Writes["Task / 主点云与相机关联 / 项目任务数"]
    Writes --> Chunk["按原块大小提交与上报进度"]
```

- 目录约定：`<ds>/lidar/<frame>.pcd` → `point_cloud`、`<ds>/camera/<cam>/<frame>.jpg` → `image`、`<ds>/calib/camera/<cam>.json` → `other`（归一化校验后写入各相机帧 `metadata_["calibration"]`）。
- 角色取路径最后命中的 `lidar`/`camera`/`calib` 段；每个主点云帧建一个 Task 并关联实际存在的 `primary_lidar` 与 `camera_<cam>`（缺相机可只绑主点云，缺主点云则跳过警告；已建主点云帧跳过）。入库后追加仍按 `DatasetItem` 建题；解绑/删除跨域写入尚未拆为远程事务。

## G3 · 3D 几何类型

`annotations.geometry` JSONB 判别联合（`discriminator="type"`）：

| `type`          | Schema 模型         | 核心字段                                | 说明                                                   |
| --------------- | ------------------- | --------------------------------------- | ------------------------------------------------------ |
| `box_3d`        | `Box3DGeometry`     | `center[3]` / `size[3]` / `rotation[3]` | 米（位置与长宽高，下限 0.05m）、弧度（7-DoF 仅改 yaw）；`extra="allow"` |
| `point_mask_3d` | `PointMaskGeometry` | `point_indices: list[int]`              | 非负整数点索引数组；`extra="forbid"`                   |

前端 TS 类型由 `pnpm api:gen` 从 `apps/api/openapi.snapshot.json` 生成至 `apps/web/src/api/generated/`（不提交 Git）。

## G4 · 工具单位与文件类型

- `ToolUnitId`：3D 点云工具为 `lidar_box_3d`（3D 框）与 `point_mask_3d`（3D 逐点掩码）；多模态项目同时可按需启用 2D 相机矢量工具单位 `bbox`、`rotated_bbox`、`region`（仅限相机 2D 多边形矢量，不含相机 `raster_mask`）、`polyline` 与 `keypoint`。
- `services/dataset.py::_infer_file_type_from_ext` 将 `.pcd` / `.bin` / `.las` / `.ply` 识别为 `file_type="point_cloud"`。

## G6 · SceneTrack 多模态成员与相机独立 2D 模型（[ADR-0215](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0215-multimodal-2d-camera-annotation-model.md)）

统一 `public.annotations` 写模型配合 `public.scene_tracks.owner_sensor_role` 同时承载主点云 3D 标注、3D 关联相机成员与相机独立 2D 标注/轨迹：

- **六种相机 2D 矢量几何与四列唯一索引**：`sensor_role IS NOT NULL` 的行支持 `bbox`、`rotated_bbox`、`polygon`、`multi_polygon`、`polyline`、`keypoint` 六种几何；部分唯一索引 `uq_annotations_camera_member_active` 按 `(task_id, scene_track_id, sensor_role, annotation_type)` 约束，保证同一 3D 对象在单路相机下每种几何类型最多 1 条活跃成员，同时允许多几何并存或独立单帧相机 2D 标注（`scene_track_id IS NULL`）。
- **传感器上下文与未标定相机成对可空**：`sensor_dataset_item_id`、`sensor_role`、`sensor_visibility` 须同空或同非空；相机行上的 `(calibration_revision, calibration_digest)` 在已标定相机成对非空，在未标定相机成对为空。
- **轨迹所有权与原地关联**：`scene_tracks.owner_sensor_role IS NULL` 表示 3D 主轨迹，`owner_sensor_role = 'camera_*'` 表示归属单一相机的独立 2D 轨迹。`POST /tasks/{id}/annotations/{aid}/link-track` 通过版本与 `SceneTrack` revision CAS 支持独立相机 2D 标注与 3D 轨迹原地关联/解绑。3D→2D 投影仅作派生参考、不覆盖人工 2D 标注；标定 `digest` 变化时关联标 `calibration_stale=true`（`PATCH` 传 `confirm_calibration=true` 复核确认）。任务有效标注统计纳入 3D 主标注、单帧独立相机 2D 与相机独立 2D 轨迹（不重复计入 3D 附属相机成员）。

## Manifest、前端 3D 渲染与投影链

```text
GET /tasks/{id}/point-cloud/manifest   （要求 project.data_type == "lidar"）
  → { point_cloud_url, point_cloud_lod_url?, point_cloud_format: "pcd",
      cameras: [{ name, role, image_url, calibration }], expires_in }
```

- **渲染管线、分块 LOD 与自适应点预算**：`project.type_key === "lidar"` 时按需加载 `ThreeDWorkbench`（独立 `vendor-three` / `vendor-three-webgpu` chunk）。`PointCloudScene` 在持久 Web Worker 解析 PCD（支持未压缩与 `DATA binary_compressed` LZF 压缩，含 `intensity` 与原生 `rgb`/`rgba` 通道，邻帧点云动态剔除/对齐亦在独立 Worker 按最新世代计算），按主透视/真·正交 BEV + Top/Side/Front 四视口单上下文 `viewport/scissor` 渲染；`3d-multimodal` 域注入共享 `GPUDevice` 统一驱动 `three/webgpu` 实例化节点管线（实例化点精灵、六路相机纹理直采样、8 MiB LRU 深度遮挡栅格）、`SharedPointPositionBuffer`（`vec4<f32>` 零拷贝共享显存）、`cuboidFitCompute`、`octreeCullCompute`（常规八叉树细化零回读）与 `Camera3DProjectionGpuPass` / `SharedCameraThumbnailProjector`，并接入 10 帧滑动帧耗时滞回的 `AutoPointBudgetController`（支持 `自动自适应 / 手动上限` 切换）。无硬件适配器或设备丢失时自动回退至 `webgl2-fallback`，由保留的 `PointCloudRecoveryDescriptor` 在 CPU 侧无损重建场景。当 API 配置只读 `POINT_CLOUD_LOD_DIR` 且已通过离线构建器 `python -m app.cli.build_point_cloud_lod` 发布原件对应的 `aap-pointcloud-lod/v1` 八叉树包时，`GET /tasks/{id}/point-cloud/lod` 与 `/lod/chunks/{chunk_sha256}` 提供经过原件身份核验的 HTTP Range 流式节点读取。详见[工作台统一 WebGPU 渲染架构](../concepts/unified-webgpu-rendering)、[ADR-0219](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0219-dual-domain-webgpu-topology-and-zero-readback-3d.md) 与 [ADR-0213](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0213-point-cloud-chunked-lod-manifest.md)。
- **nuScenes 导入**：5 通道 `.pcd.bin` 转为小端序 `binary_xyz_f32` PCD，同时保留原 `.pcd.bin`、相机图与地图指纹供可信导出（见[点云导出格式](./lidar-export-formats.md)）。
- **会话态测量层**：纯前端非持久化辅助层，锚点严格由 `PointCloudScene.pickPoint` 命中渲染点（不落地面/空域），计算三维距离/水平距离/`Δz`，切任务清空，只读模式可用。
- **3D 框 CRUD**：复用 `POST/PATCH/DELETE /tasks/{id}/annotations`（`annotation_type="box_3d"`, `tool_unit_id="lidar_box_3d"`），主视图 `TransformControls`（`G`/`R`/`T`）与 PSR 面板、三视图及相机投影四方同步，新建框与 `z = groundZ` 求交落位。
- **3D→2D 投影**（`three-d/geometry/projection.ts`，与 SUSTechPOINTS 对齐）：

```text
p_cam   = extrinsic · [x, y, z, 1]ᵀ      // 行主序 4x4 外参
p_cam   = rect · p_cam                   // 可选行主序 4x4 矫正（KITTI）
[u,v,w] = intrinsic · p_cam.xyz          // 行主序 3x3 内参
pixel   = [u/w, v/w]                     // 左上原点；仅保留 w > 0 角点
```

## 跨帧传播与 3D 质量检查闭环

- **跨帧传播**（`AsyncJob(kind="point_cloud_cross_frame")`）：支持 `sensor_scope`（`primary` 默认仅 3D `box_3d`、`camera` 仅指定 `sensor_role` 的 5 类可跨帧相机 2D 几何、`all` 同时传播 3D 与已固化相机 2D；`point_mask_3d` 与 `polyline` 不参与跨帧）。每目标任务独立事务，写入前重验权限、可编辑性与源版本；源中途修改则后续未执行帧标 `stale`。
  - 同轨迹活跃标注默认跳过。`overwrite_derived` 只更新 `derived` 标注，`overwrite` 也可更新 `keyframe` 和 `sample`。两种策略均跳过锁定标注。
  - 覆盖会原地更新几何，将时序角色设为 `derived`，保留目标帧属性（`sensor_scope="primary"` 时不动已关联的 2D 相机成员）。逐框审计记录可用于追溯，当前不支持整批回滚。
- **3D 质量检查**（独立于 2D Mask QC）：`app/services/point_cloud_quality/execution.py::execute_run` 经 `app/application/quality_execution.py` 绑定 `QualityJobLifecycle`（Celery `media` 队列、单 Run ID 参数不变；仅向 3D 投影残差与轨迹规则输入 `owner_sensor_role IS NULL` 的 3D 轨迹及已标定 `bbox` 相机成员，非 `bbox`、未标定或相机独立 2D 轨迹记入 `skip_counts` 显式隔离）。
  - 流程：冻结规则配置 + 标注版本 + `SceneTrack` revisions + 点云哈希 → 确定性规则内核（框内点数、地面贴合、尺寸异常、轨迹跳变）→ `PointCloudQualityIssue`（`open`/`resolved`/`wont_fix`/`stale`，含稳定 dedupe key 与多实体 locator）。
  - 作用域：Project/Scene 级跑单框 + 跨帧轨迹规则；Task/Annotation 级仅跑单框规则（轨迹规则记 `track_rules:scope_incomplete`）。
  - 人工处置：`services/point_cloud_quality/service.py::decide_issue` 校验 Task 绑定与源新鲜度（重开清 resolution/review，不执行 `suggested_command`）。
  - 评估晋级（`PointCloudQualityEvaluation`）：冻结已有明确人工结论且未过期 Issue（上限 20,000 条），对比 baseline/candidate 误报率与保留率，过门禁后在项目行锁下递增配置修订号。
