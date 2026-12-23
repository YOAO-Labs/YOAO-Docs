---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-22
---

# 导出

除同步单选 `voc` 返回 ZIP blob 外，导出均为异步 `POST` 返 `202 {job_id}`，产物 ZIP 在固定保存期内通过预签名 URL 下载（多目标各落 `{target}/` 子目录，单目标落包根）。

## 格式发现与家族管理

项目通过 `GET /api/v1/projects/{project_id}/formats?direction=export` 获取目标，按 `group` 展示，提交每个选中的 `format_id`。例如同一次导出可以包含 `yolo-det` 与 `yolo-seg`。

`GET /api/v1/plugins/catalog-status` 和 `GET /api/v1/admin/format-adapters` 每个内置家族返回一条记录。多变体家族的 `variants` 含 `format_id`、`label`、`media_types` 和 `capabilities`。启停针对整个家族，使用当前记录的 `revision`，旧子目标 ID 同样生效。训练依赖的 YOLO 家族停用请求返回 `409 builtin_format_required`。

外部格式适配器采用 `yoao-format-adapter/stdio-v1` 协议：官方插件经 `POST /api/v1/admin/format-adapters/official/{plugin_id}/enable` 一键启用，第三方包经 `/api/v1/admin/format-adapters/bundles/{upload,stage-url,install}` 暂存预览并提交不可变制品安装，运行环境由 `GET /api/v1/admin/format-adapters/environment` 查询。导出执行时宿主逐任务向无网 stdio 子进程流式写入 NDJSON，并接收流式 `file` / `file_chunk` / `file_handle` 与可选 `media_ref` 原图嵌入声明（总条目上限 `10,000`，导出字节上限 `512 MiB`）。

## 触发端点、参数与权限

```http
POST /api/v1/projects/{project_id}/export?targets=coco&targets=yolo-det&include_attributes=true
POST /api/v1/projects/{project_id}/batches/{batch_id}/export?targets=coco
POST /api/v1/projects/{project_id}[/batches/{batch_id}]/exports/lidar:preflight
```

| 参数 / 请求体 | 语义与约束 |
| --- | --- |
| `targets` | 可重复多选；`voc` 仅可同步单选；`video-track` 仅接受视频目标（选图片返 `400`） |
| `include_attributes` | `true`/`false`，按项目当前类别与属性 schema 兜底收敛（孤儿类别/属性不导出） |
| `video_frame_mode` | `keyframes`（默认）\| `all_frames`（按实测计帧展开，`outside` 阻断插值） |
| `axis_frame` | `iso`（默认 ISO 8855 PSR）\| `source`（反向映射回 `axis_convention`，独立缓存 key） |
| `video_overlap_policy` / `mots_frame_base` | `error`（默认）\| `z_order` \| `larger_area` \| `smaller_area`；`0`（默认）\| `1` |
| Body `scope`（视频） | 单任务闭区间 `frames(from_frame..to_frame)` 或连续 `segments(start..end)` |
| Body `lidar`（点云） | `{kitti_camera_role}`；先调 `lidar:preflight`（`ready=false` 正式导出返 `409`） |

**权限（`export.annotations`）**：`super_admin`、`project_admin`（自有项目）与项目 `reviewer` **可导出**；`annotator` 与 `viewer` **不可导出**（含批次导出与 `lidar:preflight`）。SDK/CLI 用法见[范围导出与同步 VOC](/sdk/cookbook#_9-范围导出与同步-voc)。

## 产物归属与固定期限

- 每次新上传候选分配独立 Output UUID，写入前冻结 endpoint/bucket/key、SHA/大小与固定截止（**普通 7 天 / 168h**；私有 fixture run 隔离测试 15 分钟），上传后完整回读并在最终短事务与取消串行发布。单导出上限 **64 GiB**（600s 协作读取预算）。
- 缓存命中仍须完整核验保存桶字节并只签剩余秒数（不延期）；含原地引用时不跨 Job 复用缓存。排队、生成与最终签名期间账号/API Key 撤权、轮换或 scope 变化均拒绝发布（引用的任务另需 `tasks:read`）。
- 取消走 `POST /async-jobs/{job_id}/cancel`（已完成返 `409`）；超管可通过[导出用途切换](/api/guides/storage-locations#导出用途切换)切换后续新落点，旧产物与在途交付保留原位置。
- 新 ZIP 含 `data_contract.json`（普通标注导出 `training_qualified=false`；`native_json` 对应 `format:"yoao"`, `schema_version:"2.0"`，历史 `aap` 见[原生 JSON 格式](./import#aap-json-格式)）。

## 图片与点云独立媒体交付

- **图片交付**：入队冻结来源 Dataset 集合、Task 顺序、标注/预测与原件身份（准入竞争 `409 image_export_inputs_busy`，测试源关闭 `409 fixture_run_closed`）。原地引用原图核验 SHA-256 后嵌入包内 `images/<ds>/<item>/<task>/<file>`（`storage_mode="embedded"`，见[完整原图缓存接入](verified-content.md#完整原图缓存的接入状态)与[已登记目录引用](verified-content.md#已登记目录引用)）；托管原件生成独立交付副本（168h 截止、3600s 租约）。硬上限：**20,000 Task**（DM 选中 200）、托管单件 256 MiB / 引用 64 MiB & 3200 万像素、总计 20 GiB、冻结 JSON 256 MiB、标注/预测各 100,000 行、可移植 RLE 400 万游程 / Indexed PNG 每图 255 实例。
- **点云交付（`kitti` / `pointmask` / `coco-multicamera` / `nuscenes`）**：入队冻结输入，仅项目/批次支持（selected-task 不支持）。`kitti` 固定输出 KITTI camera 坐标（不消费 `axis_frame`）；`coco-multicamera`（契约 `multicamera-coco-v2`）导出全部已保存或插值生成的相机 2D 矢量标注（覆盖 6 类 2D 几何、3D 关联与独立相机对象及未标定相机，上限 20,000 图 / 100,000 条标注 / 20 GiB）；`nuscenes` 仅接受完整 ego/ISO Scene（上限 1,000 帧 / 30,000 3D 框 / 4 GiB PCD / 21,000 媒体 / 24 GiB）。相对下载 URL 需传 `--base-url https://平台地址`。

## 视频独立媒体交付

10 种异步视频目标（`video_json`、`native_json`、`mot`、`kitti`、`yolo-frames-det`、`yolo-frames-seg`、`coco-frames-seg`、`davis`、`youtube-vos`、`mots`）共用冻结合同（168h 截止、3600s 租约）：

- Worker 从保存位置核验原件 SHA 后运行 `ffprobe -count_frames` 取得真实解码帧数并写 `metadata_receipt`（探测失败或范围/标注越界即失败，不用最大标注帧补长）。
- `fetch_videos.py` 校验 SHA 后原子落盘；`fetch_frames.py` 按 `frame_outputs` 调本地 FFmpeg 抽帧。帧号基准：MOT/YOLO/COCO 1-based、KITTI/DAVIS 0-based、MOTS 按 `mots_frame_base`。单帧 OBB/关键点在不支持的专业格式预检返 `unsupported_geometry`。
- **视频资源硬上限**：≤ **1,000 Task**、单件 5 GiB / 去重累计 20 GiB、冻结 JSON 256 MiB、标注/预测各 100,000 行、单视频/累计采样帧 100 万帧、逐帧轨迹展开 1000 万次 / 解析估算 1 亿 / 展开估算 256 MiB、每轨关键帧 & outside 各 10,000（合计 100 万）、RLE 400 万游程 / 单 Mask 4 MiB & 4096 边长 / DAVIS & YouTube-VOS 每序列 254 对象、栅格 268M 像素、ZIP 20 万成员（单成员 512 MiB / 临时 ZIP 8 GiB）。

## 3D box 坐标系（`axis_frame`） {#export-axis-frame}

`box_3d` 默认按平台 **ISO 8855** PSR 导出；传 `axis_frame=source` 时仅对 `native_json` 反向映射回数据集 `axis_convention`（见[坐标系约定](/user-guide/datasets/lidar-axis-convention)）并附加 `axis_frame`/`axis_convention` 字段供导入还原。
