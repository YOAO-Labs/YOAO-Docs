---
audience: [project_admin, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-21
---

# 点云 / 多模态数据集导入格式

平台直接接受原生目录约定，既支持本地 ZIP 归档上传，也支持通过[数据来源与增量同步](./sources)从受控目录、外部 S3、只读 SFTP 或跨网络站点 Agent 原地引用/托管复制接入；nuScenes / KITTI 等异构公开格式须先离线转换或脚本入库。

## 原生目录约定

路径为 ZIP 内或外部数据来源根下的逻辑相对路径（非对象存储 key）：

```
<dataset_name>/lidar/<frame>.pcd              # 点云帧（支持 .pcd / .ply / .bin / .las；不含 .laz）
<dataset_name>/camera/<cam>/<frame>.jpg       # 同帧各相机图
<dataset_name>/calib/camera/<cam>.json        # 该相机通用标定
```

- **支持的点云格式**：支持 `.pcd`、`.ply`、`.bin`（挂载来源接入时须显式声明 `bin_layout`：`xyz_f32` / `xyzi_f32` / `xyzir_f32` / `xyzrgb_f32`）与 `.las`；`.laz` 压缩点云暂不支持。工作台按已核验的格式与 `bin_layout` 自动选择对应解码器渲染。
- **帧对齐键与多 Scene 作用域**：同 Scene 内 lidar 与各相机同帧按文件名 stem 对齐（如 `000970`），相机名取 `camera/` 下一段。多 Scene 目录（如 `seq_a/lidar/0001.pcd` 与 `seq_b/lidar/0001.pcd`）按 `(scene_key, frame_stem)` 独立分组，不再因跨场景同名 stem 相互覆盖或混用标定。
- **目录别名**：`lidar_point_cloud_*` / `velodyne` / `points` → `lidar`；`camera_image_*` / `image` / `cam` → `camera`；`calibration` → `calib`。
- **单 Scene vs 多 Scene 与增量登记**：顶层直接是角色目录（`lidar/` `camera/` `calib/`）判定为单 Scene（取 Dataset 名）；顶层为多个场景名子目录且各自内含 `lidar/ camera/ calib/` 判定为**多 Scene**。通过外部数据来源接入多模态目录时，首次关联及后续第二轮增量登记都会自动按 Scene 组帧并补建对应 3D 任务、相机链接与标定；切勿将 `lidar` / `camera` / `calib` / `image` / `video` 用作顶层 Scene 名。
- **跨帧导航与 ZIP 边界**：ZIP 自动推断 Scene 仅在数据集尚无任何 Scene 或 Scene 分配时触发，对象桶历史扫描不推断 Scene。跨帧导航（`Shift+→`、邻帧叠加）按 Scene 内 `frame_index` 推进，跨 Scene 不串帧。

## 时序声明与 Scene 模式关联硬门

- 数据集有 Scene 即派生 `has_scenes=true`。导入时开启「声明为时序数据集（`is_temporal`）」会在 ZIP 未推断出合法 Scene 时整体回滚并返回 `422`。
- **对称硬门**（不匹配返回 `422`，仅拦新关联）：Scene 模式项目**只能**关联含 Scene 的数据集，普通项目只能关联不含 Scene 的数据集；`point_cloud` 与 `lidar` 归为同一媒体类型。详见[项目管理 · scene 模式项目](/user-guide/projects/#scene-模式项目)。

## ZIP 上传上限与响应要点

- 上限同图像 ZIP：压缩与展开各 **≤ 200 MiB**、**≤ 5,000 文件**（中央目录 ≤ 10,000）、单文件 **≤ 100 MiB**、压缩比 **≤ 100:1**。nuScenes 单 Scene（约 80 MB）可直接传 ZIP，多 Scene 请用脚本。
- 按内容哈希去重，跨相机同帧名不冲突；整包在单一事务中提交（撤权/归档/时序校验失败整体回滚）。
- `scene_inference_notes` 中出现 `N calib items left frame_index=NULL` 属正常（标定为 Scene 级）；若提示保留角色目录与 Scene 目录混用需修正顶层结构。

## 标定 JSON Schema

`calib/camera/<cam>.json` 仅保留以下三字段，其余上游杂键自动剥除；若三字段本身非法则跳过该相机并告警。人工标定修订优先，导入不会覆盖。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `extrinsic` | 16 float (row-major) | lidar → camera 的 4×4 外参矩阵 |
| `intrinsic` | 9 float (row-major) | 相机内参 3×3 矩阵 K |
| `rect`（可选） | 16 float | KITTI 4×4 矫正矩阵，非 KITTI 省略 |

```json
{
  "extrinsic": [-0.9994, 0.033, -0.0039, 0.2049, 0.0025, -0.0419, -0.9991, 0.0014, -0.0332, -0.9986, 0.0418, -0.1094, 0, 0, 0, 1],
  "intrinsic": [1210.06, 0.0, 1022.43, 0.0, 1205.85, 792.54, 0.0, 0.0, 1.0]
}
```

## 外部数据集转换

- **SUSTechPOINTS / xtreme1**：目录布局已兼容，直接打 ZIP 上传。
- **nuScenes**：使用 [`apps/api/scripts/import_nuscenes_scene.py`](https://github.com/YOAO-Labs/YOAO/blob/dev/apps/api/scripts/import_nuscenes_scene.py)（仅依赖 numpy 与 Pillow；首次使用前管理员须先准备版本化托管桶）：

```bash
cd apps/api
PYTHONPATH=. uv run python scripts/import_nuscenes_scene.py \
  --nuscenes-root /data/nuscenes-mini --scene-tokens scene-0061,scene-0103 \
  --dataset-name nu-mini-multi --frame ego
```

  - **`--scene-tokens` 避坑**：参数值是 `scene.json` 的 **`name`**（如 `scene-0061`），**不是** 40 位十六进制 UUID token（UUID 会匹配失败）。
  - **`--frame ego` vs `sensor`**：默认 `ego`（转到车体系 `iso_8855`，nuScenes 可信导出**只接受 `--frame ego`**）；`sensor` 保留原始系（`apollo`）。同一数据集不能混用两种模式。
  - **幂等重跑与位姿回填**：对同名 Scene 重跑脚本会补齐相机尺寸与可信导出合同且保留已有标注；缺少逐帧 `ego_pose` 时可用 `scripts/backfill_frame_poses.py --dataset-id <ID> --nuscenes-root <DIR>` 幂等补齐。非 nuScenes 数据无 ego pose 时跨帧自动化自动降级。
  - **DB 与 MinIO 非原子**：导入失败时 DB 回滚但已上传对象保留；`scripts/reset_datasets.py` 是全库重置（需显式 `MIGRATION_DATABASE_URL`）且**不删 MinIO 对象**，切勿当作对象清理命令。
- **KITTI**：暂未内置转换脚本，可参考 SUSTechPOINTS `tools/trans_kitti_labels.py` 适配为原生目录树。
- **坐标系约定**：选错会导致 BEV 车头方向错位，详见[点云坐标系约定](./lidar-axis-convention)。
