---
title: 平台概念与术语
audience: [annotator, reviewer, project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 平台概念与术语

## 核心实体与关系

| 名词 | 英文 | 定义与依赖边界 |
| --- | --- | --- |
| **项目** | Project | 标注任务顶级容器，绑定数据类型、启用工具、类别/属性与成员角色。 |
| **数据集** | Dataset / DatasetItem / Scene | 原始多媒体资产容器与样本索引；连续时序帧按 `Scene` 聚合，同一数据集可关联多个项目。见[数据集与存储](datasets/)。 |
| **存储位置与来源** | Storage Location / DatasetSource | 承载托管原件、预览或训练产物的受控存储位置，以及持续提供原地引用或托管同步的外部目录来源。 |
| **批次** | Batch | 项目内的任务切片包；标注员与质检员按批次分工。 |
| **任务** | Task | 单条待标数据（1 张图 / 1 段视频 / 1 帧点云）。团队版状态：`pending → in_progress → review → completed / rejected`；个人版无审核环节，直接流转至 `completed`。 |
| **标注 / 预测** | Annotation / Prediction | Annotation 是人工确认的正式结果；Prediction 是模型候选，不计入最终导出，须采纳后才变为 Annotation。 |
| **标注对象** | Label / Result | 单个几何形状 + 类别/属性组合；一条 Annotation 可含多个 Label。 |
| **在线学习** | Online Learning | 从已审核标注冻结不可变数据版本，在独立 GPU 执行器训练权重并回流预标的闭环。见[在线学习](online-learning/)。 |
| **训练数据版本** | Training Dataset Version | 按规范任务（检测/分割）独立演进的不可变快照，含正负样本、train/val 划分与 SHA-256 摘要。 |
| **训练实验** | Training Run | 在独立执行器上执行的一次受控训练，记录指标、脱敏日志与最佳权重。 |
| **候选模型与发布** | Trained Model & Release | 从成功实验注册的候选权重，经样本试用核验后发布为项目默认预标模型，支持多代回退。 |
| **主动学习** | Active Learning | 基于模型不确定性与启发式规则筛选高价值未标样本，经人工审核进入标注队列。 |

## 视频标注术语

| 名词 | 英文 | 含义 |
| --- | --- | --- |
| **轨迹** | Track | 同对象跨帧标注，保存为一条 `video_track_*` annotation。 |
| **关键帧** | Keyframe | 手工确认或模型输出的控制点（含 `frame_index` 与几何）。 |
| **插值帧** | Interpolated frame | 相邻有效关键帧之间由前端实时插值显示，不逐帧落库。 |
| **消失** | Outside | 闭区间表示目标不存在；插值与导出均不跨过 `outside` 段。 |
| **遮挡** | Occluded | 目标存在但不可见或部分遮挡，仍参与插值。 |

## 版本模式与角色权限边界

平台支持两种运行版本（`YOAO_EDITION`）：

- **团队版（`team`，默认）**：多账号协作，包含成员管理、质检审核、绩效看板、审计日志与离线分析。
- **个人版（`personal`，含个人桌面版）**：本地单人会话，隐藏成员、质检审核、审计与团队绩效入口；任务标注完成后直接进入 `completed`（不写入审核元数据），已获准的兼容推理服务按需对新旧项目自动可用。

团队版将**账号平台角色**与**项目角色**解耦：同一账号可在 A 项目做标注员、B 项目做质检员、C 项目只读观察，无需切换账号。

### 平台角色（账号级）

| 角色值 | 显示名 | 权限范围 |
| --- | --- | --- |
| `super_admin` | 超级管理员 | 全平台用户、存储位置与站点 Agent 治理、九用途映射、模型服务注册、系统监控；可见全部项目与数据集 |
| `project_admin` | 项目管理员 / 数据管理员 | 管理自建项目与数据集；对自建数据集及获授权存储位置承担数据管理员职责（来源同步、质检、视图与冻结） |
| `employee` | 员工 | 参与项目；具体权限由各项目角色决定 |
| `viewer` | 观察者 | 只读，开放注册默认角色；加入项目时也只能为只读，不会自动升级 |

### 项目角色（成员级）

| 角色值 | 显示名 | 权限范围 |
| --- | --- | --- |
| `annotator` | 标注员 | 查看并完成分配给自己的任务 |
| `reviewer` | 质检员 | 审核已提交任务（通过/退回）；享有全项目导出权限 |
| `viewer` | 观察者 | 只读，不可标注、质检或导出 |

> 员工可在不同项目担任不同角色，但**同一项目内只能有一个项目角色**。

![角色权限矩阵](./images/superadmin/users/permission-matrix.png)

## 数据集与存储术语

| 术语 | 含义与边界 |
| --- | --- |
| **托管原件 vs 原地引用** | **托管原件**由平台复制到受控存储并按内容寻址保管；**原地引用**保留文件在外部 S3 / SFTP / 受控目录或远端站点，平台仅存元数据、SHA-256 与预览，按需回源读原图。 |
| **内容身份与样本可用性** | 以原件完整字节 SHA-256 驱动去重与核验。五种状态：**已索引**、**原图可读**（校验通过）、**仅预览可用**（原件暂不可达但缩略图可用）、**来源异常**（缺失或被篡改）、**已冻结版本**（已生成独立训练副本）。 |
| **连接器 / 存储位置 / 九用途映射 / 已保存目标** | **连接器**存外部 S3/SFTP 凭据；**受控存储位置**是纳管物理单元（对象存储桶、受控目录、站点 Agent 目录）；**九用途映射**决定 9 类新写入的默认落点；**已保存目标**是复用的连接+前缀模板。 |
| **只读站点 Agent 与备用来源** | **站点 Agent** 部署在跨网络机房提供只读目录扫描与原件读取；主来源离线时可绑定同 SHA-256 的**显式备用来源（Reference Replica）**接管原图读取。 |
| **归档 vs 保留与回收** | **数据集归档**仅冻结业务入口（禁导入/禁关联新项目），不删物理文件；**受控回收**需确认零引用且超过保留冷却期，再由超管释放底层空间。 |

## AI 与后台作业

- **模型服务**：按 [Inference Protocol v2](/plugins/protocols/inference-v2) 接入的外部推理服务。
- **后台作业（Job）**：异步批处理单位，状态流转 `pending → running → completed / failed / cancelled`。

<details>
<summary>后台作业 kind 完整对照表（34 种）</summary>

| kind | 中文含义 | kind | 中文含义 |
| --- | --- | --- | --- |
| `batch_predict` | 批量预标 | `storage_usage` | 存储容量与账目盘点 |
| `video_tracker` | 视频追踪 | `storage_migration_inventory` | 对象存储迁移清单盘点 |
| `predictions_import` | 预测导入 | `storage_migration_copy` | 对象存储迁移复制与校验 |
| `prediction_retry` | 失败预测重试 | `managed_original_verification` | 托管原件完整性核验 |
| `export` | 标注导出 | `managed_original_reclaim` | 托管原件到期受控回收 |
| `dataset_import` | 数据集连接器导入 | `managed_reference_reconciliation` | 原件引用关系对账 |
| `dataset_scan` | 目录来源扫描 | `video_asset_retry` | 视频探测与派生资产重试 |
| `dataset_registration` | 样本登记与增量同步 | `video_correction` | 视频轨迹智能纠错 |
| `dataset_quality` | 图片质量检测 | `video_track_quality` | 视频轨迹质量检测 |
| `dataset_quality_review` | 质量批量人工复核 | `point_cloud_cross_frame` | 点云跨帧传播与跟踪 |
| `create_tasks` | 建任务（大数据集关联） | `scene_cross_frame` | 图像序列跨帧传播 |
| `training_dataset` | 训练数据版本构建 | `point_cloud_quality` | 3D 点云质量检测 |
| `training_run` | 在线学习训练执行 | `media_backfill` | 媒体元数据补生成 |
| `training_preview` | 训练数据增强预览 | `audit_archive` | 审计日志月分区归档 |
| `sample_evaluation` | 模型逐样本评估 | `mask_qc` | Mask 质检 |
| `active_learning_round` | 主动学习选样轮次 | `mask_repair` | Mask 批量修复 |
| `mask_repair_rollback` | Mask 修复回滚 | `mask_format_import` | Mask 格式导入 |

</details>

## 状态机速查

### Task 状态

```mermaid
stateDiagram-v2
    [*] --> pending: 创建任务
    pending --> in_progress: 领取/开始标注
    in_progress --> review: 提交质检
    review --> completed: 质检通过
    review --> rejected: 质检退回
    rejected --> in_progress: 重新修改
    completed --> [*]
```

> `rejected` 在队列中显示为「待重做」并附结构化原因；`uploading` 仅在直传创建任务期间短暂存在，完成后自动转为 `pending`。个人版没有 `review` / `rejected` 状态，任务由 `pending` / `in_progress` 直接完成至 `completed`。

### Batch 状态

```mermaid
stateDiagram-v2
    [*] --> draft: 创建草稿
    draft --> active: 指派并激活
    draft --> pre_annotated: 运行 AI 批量预标
    pre_annotated --> active: 激活供人工接管
    active --> annotating: 开始作业
    annotating --> reviewing: 全部送审
    reviewing --> approved: 全部通过
    reviewing --> rejected: 批次整体驳回
    approved --> archived: 归档
```

> 完整流转与所有者重激活规则见[批次与分配](./projects/batch)。

## 易混淆概念对照

| 概念组 | 关键区别 | 常见误区纠偏 |
| --- | --- | --- |
| **Annotation vs Prediction** | Annotation 为人工正式标注；Prediction 为模型候选。 | Prediction 不进最终导出，必须采纳为 Annotation。 |
| **Task vs Batch** | Task 为单条作业数据；Batch 为分派用的任务切片包。 | 按 Batch 分工，在工作台逐 Task 提交。 |
| **Project vs Dataset** | Dataset 存原始多媒体与索引；Project 绑类别/工具/人员。 | 同一 Dataset 可复用于多个不同目标的 Project。 |
| **训练数据版本 vs 原始数据集** | 训练数据版本是冻结的不可变快照；原始数据集持续可变。 | 训练必须从冻结数据版本启动，以保证可复现性。 |
| **个人筛选视图 vs 训练数据版本** | 个人视图是动态查询条件；训练数据版本物理冻结图片、标注与划分。 | 保存筛选视图不会冻结样本，训练前须显式生成版本。 |
| **切换用途映射 vs 历史对象迁移** | 切换映射只影响后续新写入；迁移才搬迁存量对象。 | 改映射后历史原件和已冻结版本仍读原存储位置。 |
| **数据集归档 vs 原件物理回收** | 归档只封存业务入口且可恢复；回收才释放对象存储空间。 | 归档不释放物理容量，须零引用且过冷却期后回收。 |
