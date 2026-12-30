---
title: 在线学习与训练体系
audience: [dev, ops]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 在线学习与训练体系

在线学习与模型训练体系打通「审核标注沉淀 → 冻结数据快照物化 → 独立算力受控训练 → 逐样本评估与决策 → 模型动态回流预标注 → 主动选样与自动触发」端到端闭环。

## 一、体系全景与核心架构

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/online-learning-loop.svg"
  alt="在线学习端到端闭环架构：从审核标注到数据版本快照、独立执行器训练、逐样本评估、模型注册发布、动态回流预标注，再到主动选样与自动触发策略"
  caption="在线学习端到端闭环数据流全景"
/>

### 1.1 四项核心设计边界

- **不可变快照**：数据版本发布即只读，图片、标签与 ZIP 清单永不原地篡改，派生分析与训练均绑定完整 SHA-256。
- **无 ML 依赖监督器 + 执行器动态发现与自动试训核验**：平台核心与 `training-supervisor`（`apps/training-executor`）零 PyTorch/CUDA 依赖。训练器以只读非 root 容器镜像或本地 `yoao-trainer/v1` 包封装（遵循 `yoao-extension-manifest/v1` 与 `yoao-trainer/v1`，见[开发自定义训练器插件](/plugins/sdk/trainer-quickstart)）。在线执行器自动扫描本地训练器包（默认数据目录下 `trainer-plugins`，可选 `TRAINING_LOCAL_PLUGIN_ROOTS` 覆盖，无需 `local-plugins.json` 或重启执行器），并在心跳 `discovered_local_plugins` 中上报入口、依赖锁、清单与整包 `package_digest`。注册表 `yoao_learning_v1.trainer_plugins` 强制「发现不等于资格」，选择镜像或节点已发现本地包后经 `POST /api/v1/admin/trainer-plugins/trials` 由执行器直接复用 `yoao-trainer/v1` 运行 `describe`、`validate-config` 与断网只读固定样本真实 `train` 试训核验（本地包无需 Docker，试训禁止发布且不自动启动正式训练，不要求手填能力 JSON 或上传冒烟报告）；通过后平台持久化节点范围 `approved_artifact` 并在 `/claim` 与 `/previews/claim` 响应的 `approved_local_plugins` 中回传同步，每次认领均复核数据库 `enabled` 状态、资格证据、节点归属与实时磁盘/心跳摘要，阻断审批后文件篡改、跨节点执行或撤销后继续接单。训练节点通过 `/api/v1/admin/training/nodes/provision` 统一登记 `<node>/<GPU-UUID>`、`<node>/cpu-N` 与 `<node>/augmentation-preview/cpu-0` 规范资源 ID，按节点/用途/物理槽位签发受限令牌，并经独立状态目录 OS `flock` 确保物理 GPU 严格互斥；远端节点复用 `/api/v1/admin/remote-nodes/*` 一次性配对密钥，优先直连预签名 URL（`direct_url`），直连不可达时自动建立随机临时端口（`0`）受限训练反向隧道增量同步冻结样本并回传检查点与产物。
- **不可变 Attempt 隔离**：重试或断点续训均新建 `TrainingAttempt`，不覆盖历史指标曲线或前次权重。
- **同机只读冻结视图、单卡交接与设备反伪造**：同机训练支持基于 CoW 与 GC 租约的只读冻结数据集复用（避免大数据集重复拷贝下载）；单 GPU 个人/同机场景执行训练独占交接并在训练结束后按条件恢复原推理服务；设备探测层统一覆盖 CPU / CUDA / MPS 检测并内置防伪造与安装前预检。
- **数据驱动回流门禁**：按训练器产出的 `serving_compatibility` 匹配受控推理插件，双向校验类别顺序、产物格式与运行时资格，固定样本试跑后由负责人 CAS 发布。

### 1.2 核心领域模型

| 实体模型 | 数据库表 | 核心职责 |
| :--- | :--- | :--- |
| **`TrainerPlugin`** | `yoao_learning_v1.trainer_plugins` | 训练器自动试训核验、不可变 OCI 摘要或节点范围 `approved_artifact` 绑定与状态机（`registered→qualified→enabled↔disabled→retired`） |
| **`ProjectTaskDataset`** | `project_task_datasets` | 按 `(project_id, canonical_task)` 唯一标识项目的任务版本流 |
| **`TrainingDatasetVersion`** | `training_dataset_versions` | 冻结快照、物化媒体与 ZIP 归档的唯一持久所有者，序号单调递增 |
| **`TrainingRun` / `TrainingAttempt`** | `training_runs` / `training_attempts` | 不可变实验配置与单次物理执行尝试（绑执行器、租约、观测与回执） |
| **`TrainingResourceLease`** | `training_resource_leases` | 物理 GPU/CPU 算力租约，关联 OS 文件锁与心跳 |
| **`TrainingStudy` / `TrainingTrial`** | `training_studies` / `training_trials` | 有预算约束的串行超参搜索计划（网格上限 `20` 项） |
| **`SampleEvaluationRun`** | `sample_evaluation_runs` | 面向冻结数据版本的逐样本一对一匹配评估 |
| **`TrainedModelVersion` / `ModelRelease`** | `trained_model_versions` / `model_releases` | 权威权重资产与不可变发布历史（`ProjectModelSelection` 锁定当前选用） |
| **`LearningPolicy` / `LearningTrigger`** | `learning_policies` / `learning_triggers` | 增量语义基线自动重训策略与触发审计 |
| **`ActiveLearningRound`** | `active_learning_rounds` | 人工审核主动选样轮次 |

## 二、训练数据版本化与快照物化

### 2.1 任务契约与版本流

- **规范视觉任务（`packages/python-sdk/contracts/task` / `yoao.contracts.task`）**：`detect`、`segment`、`classify`、`pose`、`obb`；统一原生 JSON / COCO / Ultralytics YOLO 转换。
- **多边形约束（`yoao.contracts.training.dataset`）**：简单多边形实例分割采用 `schema 3`（兼容读 `schema 2`），强制规范起点/闭合方向，拒绝自相交、重复顶点与有损降采样，严控顶点数与每图实例数。
- **负样本与视频边界**：构建按所选单一任务/工具过滤，未选工具仅计数不视作负样本；视频抽帧样本 `media_type=image`、来源 `media_type=video`，必须直接读取原始视频文件（禁止用浏览器转码副本）。
- **任务版本流与占号**：`ProjectTaskDataset` 按 `(project_id, canonical_task)` 隔离；分配正整数 `ordinal` 前加项目级 PostgreSQL Advisory Lock；失败/取消/删除均不回收序号；重试沿用原序号并更新 `attempt_id`。父版本代表分区继承，不必是上一自然序号。普通 API 与构建 Worker 均经 `yoao_learning_v1` 固定能力读写版本。

### 2.2 语句级快照、原件身份与物化

```
[API 准备：单语句选择快照（ProjectTaskSourceReader，上限 20,001）+ 释锁核验原件]
        │  （重锁复核选择/标注/原件 → 变化则 409 → 同事务写版本与 Job）
        ▼
[Celery Export Worker（workers/training_dataset.py）]
  1. 优先读版本保留媒体，缺失时按冻结原件收据回源并完整核验 SHA-256 / 大小 / 尺寸
  2. training_dataset_bridge 连通分组（同内容 SHA 或同 scene 强制同分区，累计祖先映射防泄露）
  3. 组装规范目录、上传媒体/掩码/ZIP 并条件读回核对真实 SHA/大小
  4. 按 Version→Job 加锁复核权限/attempt/快照摘要后原子发布 ready 与通知
```

- **托管与引用原件限额与收据**：
  - **托管图片（`managed_original_contract=1`）**：单图上限 `256 MiB` / `1 亿像素`（JPEG/PNG/WebP/BMP/TIFF，EXIF 逻辑尺寸），每版本上限 `20,000` 样本 / `20 GiB`。快照固定 `original` 收据与原 Key 指纹（不存 Bearer/JWT），通过 `original_sources.resolve_task` 按保存位置核验；历史缺收据且无保留副本时拒绝猜桶回源。
  - **原地引用与组合筛选**：`dataset_filter` 复用 `dataset_workbench.item_query` 在单条 PG 语句内限定成员；快照固化 `asset_source_contract=1` 与 `source_lineage_contract=1`（仅含安全业务 ID/路径摘要/修订时间，不含宿主路径或凭据），Worker 用自身 Celery 节点已核验锚点读源。引用单图沿用严格读取上限 `64 MiB` / `3,200 万像素`（JPEG/PNG/WebP）。
- **冻结前缀归属（`TrainingDatasetVersion.storage_ref`）**：创建事务、首次 I/O 前固定平台 Location、配置修订、binding 代次、物理前缀（逻辑根 `projects/{project_id}/datasets/{version_id}/`）；由 `training_dataset_storage` 统一解析，不随后续 `training_bucket` 配置漂移。旧 NULL 归属仅通过显式 `storage-pin` 完整核验后固定；删除时同事务复制完整归属到 `TrainingStorageDeletion`，数据库拒绝普通改写与含固定事实的降级（离线恢复见[训练版本存储归属部署顺序](/ops/deploy/storage-recovery#训练版本存储归属的部署顺序)）。
- **特征分析与版本比对（`training_dataset_analyses`）**：异步派生宽高比（6 档）、20×20 框中心/尺寸热力图与目标频次阶梯（0/1/2–5/6–10/11–20/21+）；跨版本以图像内容 SHA + 类别名 + 舍入坐标识别真实修正（与 `source_lineage` 变化分列）；媒体预览仅从保留字节输出受权限保护的认证 Blob。

## 三、受控训练执行与算力调度

### 3.1 入口与统一筛选协议

- **全局训练中心**：`/training?tab=start|queue|warehouses`（按 `managed_project_scope_clause` 聚合全局实验与 GPU 状态）。
- **项目学习工作区**：`/projects/:id/learning` 四标签页（`training` / `data` / `models` / `automation`）。
- **统一筛选协议**：数据版本与训练实验列表共用 `services/training_list_filters.py`（支持 `q`、`status`、`task`、`framework`、`created_from`、`created_to`，返回 `filtered_total`、`unfiltered_total`、`status_counts`）。

### 3.2 监督器、容器隔离与产物归属

- **执行链**：`training-supervisor` 轮询 `/api/v1/internal/training` → 取得 `/state` 文件锁并对账清理残留孤儿容器（按 `yoao.trainer.gpu_resource_id`）→ 校验下载冻结数据集并先落盘 `assignment.json` → 拉起一次性容器（`--network=none`、`cap_drop=ALL`、`no-new-privileges`、只读挂载）→ 立即启动单调时钟 `ProcessBudget` 看门狗与脱敏日志管道 → 确认进程/容器完全退出后上传产物/已提交检查点并提交本地固化的 `finish` 回执。
- **失联保护（`lost`）**：心跳超时仅置 `lost`，**绝不自动释放 GPU 租约**，防网络抖动导致显存踩踏。
- **加载器成员回执与 `TrainingRun.storage_ref`**：Ultralytics（`im_files`）与 LibreYOLO（`img_files`）上报实际加载样本集合由 API 回读核验，防止原生过滤静默缩小训练集。新实验创建事务固定 `purpose=training-run` 物理前缀（逻辑 `projects/{project_id}/runs/{run_id}/attempts/{attempt_id}/`），`TrainedModelVersion` 经同项目 Run/Attempt 外键与发布清单解析来源（不另存物理归属）；旧 NULL 需终态无租约后显式核验接管（部署顺序见[训练实验产物归属](/ops/deploy/storage-recovery#训练实验产物归属的部署顺序)）。训练账本由 `yoao_learning_v1` 能力管理，完成回执与租约释放同事务。

### 3.3 官方参考训练器插件与检查点

官方插件维护于 `YOAO-Labs/YOAO-Plugins`（非 root `10001:10001`、全程 `--network=none`）：

| 维度 | Ultralytics YOLO（`yoao.trainer.ultralytics-yolo`） | LibreYOLO（`yoao.trainer.libreyolo`） |
| :--- | :--- | :--- |
| **固定版本与模型** | Ultralytics `8.4.183`；YOLOv8/11/26 `n/s/m/l/x` 检测与 `-seg`（30 项） | LibreYOLO `1.6.0`（零 ultralytics 依赖）；`libreyolo9t/9s/9m/9c`（4 项） |
| **任务与回流** | `detect`、`segment`（经 `ultralytics-yolo` 插件回流，支持多边形与 RLE） | `detect`（经 `libreyolo` 插件回流） |

- **受控权重初始化（`training_initialization`）**：选同项目保留候选作 `weights-only` 起点，首个 batch 前核对骨干、类别数与全部状态张量，并记录 epoch/optimizer/scheduler/scaler/EMA 干净重置证据。
- **不可变检查点**：轮次写入后原子替换 `checkpoint.json`（先 `fsync`）；中途取消/失败仍校验并上传已提交检查点，断点续训创建新 `TrainingAttempt`（LibreYOLO 强制 `weights_only=True`）。

### 3.4 增强预览、串行超参搜索与脱敏观测

- **原生增强预览（CPU-only 沙箱）**：使用独立 `TrainingPreviewResourceLease`（`augmentation-preview/cpu-N`），容器层强制不挂 `--gpus`、注 `NVIDIA_VISIBLE_DEVICES=void`、`CUDA_VISIBLE_DEVICES=""`、`--cpus=1`、`16 GiB` 内存、`--pids-limit=128`、`--network=none` 与 `45s` 超时强杀，复核回执 `cuda_initialized == false`。产物落 `projects/{project}/previews/{preview}/`，`24h` 过期由 `cleanup` 队列回收；负责人 DELETE 经 `training_previews.expire` 标记到期并复用取消语义。
- **有预算串行超参搜索（`TrainingStudy`）**：创建时确定性解析完整参数网格（上限 `20` 项，不截断），Beat `check_studies` 每 `10s` 推进；锁序固定 `项目 advisory → 授权 → Study FOR NO KEY UPDATE → Run`，入队前预扣 `native_budget` 并按 `native_accounting` 动态算余额（失败/停止宽限/超时均计入）。
- **观测与日志脱敏（`training_observability`）**：采样流与日志流各维护单调游标（每次最多追赶 3 页）；单行硬截断 `8192 B`，写临时文件前脱敏 ANSI/控制符/URL/API Token/赋值/宿主绝对路径，单实验日志上限 `8 MiB`。

## 四、模型评估、决策与预标注回流

### 4.1 冻结逐样本评估

`SampleEvaluationRun`（`ml.cpu` 队列）在冻结数据版本验证集上执行置信度优先的同类一对一贪心匹配（顺序无关，报告 Precision/Recall 与类别漏检/虚警，不冒充原生 COCO AP）：

- 受控推理端（`ultralytics-yolo` 等支持自训回流的插件）在 managed 目录用 `flock` 条带锁覆盖加载/推理/写盘，暴露 `/managed-evaluation/profile` 与 `/managed-evaluation/requests/{request_id}[/seal]`；取消或封存写墓碑防迟到请求重跑。
- Run 固定候选/部署/数据/类绑定/阈值/预处理/profile，样本请求 ID 按 Run UUID + ordinal 确定性 UUID5 生成；经 `yoao_learning_v1` 由 generation/attempt/claim 围栏迟到 checkpoint，重试仅重置失败样本并建新 generation。

### 4.2 指标比较与模型谱系/决策

- **横向对比**：仅当验证集快照摘要、类别顺序与评估器语义完全一致时允许曲线叠加；报告解析限 `32 MiB`、拒 NaN/Infinity、按 SHA-256 进程缓存上限 `64` 项（读时对实验持 `FOR SHARE`）。
- **谱系与发布**：`model_lineage` 仅做显式单跳投影并拦截环路；`model_decisions` 追加候选标记（`RESTRICT` 外键保历史留痕）；发布独立写 `model_releases` 并按 `(project_id, task)` 的 `ProjectModelSelection` 做 generation CAS 切换。
- **部署检查事务分段（`application/trained_model_deployment.py`）**：已 `ready` 在线复查复用原事务（临时故障 503）；需安装时先提交 `checking` 与 `check_id` 并释放锁再执行外部安装/试用，完成后重取项目权威与 `training_claims.project_lock` 仅允许同 `check_id` 回填 `ready`/`failed`（期间撤权则拒绝回填、保留 `checking`）。

<span id="模型回流与托管注册表" aria-hidden="true"></span>

### 4.4 预标注动态回流与收据协议

自训检测（`detect`）与已合格 YOLO11n 实例分割（`segment`，见[实例分割闭环](./instance-segmentation-learning)）经核验与人工发布后回流预标注：

1. **安装与收据**：平台调推理端 `POST /managed-models` / `GET /managed-models/{version_id}`（Bearer 认证），推理端校验字节数、SHA-256、任务、框架版本与类别顺序后原子落盘权重与 `receipt.json`（字段见[受控模型部署协议](/plugins/protocols/inference-v2#_12-受控自训模型部署协议-managed-models)）。
2. **固定样本试用与人工发布**：平台带 `context.model_id="trained:{version_id}"` 与 `context.frozen_model_ref` 在原冻结版本的一张验证图上试跑，成功置部署 `ready`；负责人确认后显式创建发布。
3. **动态解析与固定路由**：`trained_models.resolve_reference()` 将 `project-release` / `project-release:segment` / `trained:{version_id}` 解析并冻结至预标快照（重试沿用冻结版本，目标实例不可用不切换其他权重）。详见[模型服务接入、路由与认证](./ml-backend-routing-and-auth)。

## 五、持续迭代与运维规范

### 5.1 自动学习策略与主动选样

- **自动学习策略（`LearningPolicy`）**：按任务配置、共享项目级串行限制（数据库部分唯一索引限每项目同时仅 1 个活跃自动实验），默认关闭。按「有序类别 + 原图 SHA-256 + 规范化标签」计算语义摘要，仅统计训练分区真实图像/标签增量；每次成功训练后才推进语义基线，失败或取消保留原基线防重触。检查阶段先释锁调 `prepare_selection`，重锁复核策略修订与活动 Trigger 后再 `finalize_selection`。
- **人工审核主动选样（`ActiveLearningRound`，`ml.cpu` 队列）**：从未分派、无编辑历史图片池按同 SHA/同场景连通组选代表样本——`75%` 难例挖掘（`max(1 - score)` + 跨类最大 IoU）+ `25%`（向上取整）随机探索；仅经 `BatchService` 移入新批次，绝不写伪标签。经 `yoao_learning_v1` 维护账本。

### 5.2 版本化参数契约与配方

- `tools/snapshot_native.py` 在开发期以 AST 静态解析框架原生参数并固化到 `packages/python-sdk/contracts/training`（`yoao.contracts.training`），运行期完全脱机。
- 配方（`training_recipes` + 不可变 `training_recipe_revisions`）保存原始 `user_values`（不回写 `effective_values`），由 `training_recipes.write_revision` / `archive_recipe` 按 head CAS 原子维护。

### 5.3 存储前缀、清理与队列拓扑

`S3_TRAINING_BUCKET`（默认 `training`，**禁止配置桶级自动过期**）下含 5 类前缀（各实体均持不可变内部 `storage_ref`；删除采用「同事务写 `training_storage_deletions` → 提交后物理删除 → 失败由 Beat 每分钟按 `FOR UPDATE SKIP LOCKED` 每次最多 `100` 条补偿」两阶段清理）：

- 数据版本素材：`projects/{project_id}/datasets/{version_id}/media/`
- 数据版本打包：`projects/{project_id}/datasets/{version_id}/attempts/{attempt_id}/dataset.zip`
- 训练产物与权重：`projects/{project_id}/runs/{run_id}/attempts/{attempt_id}/`
- 增强预览：`projects/{project_id}/previews/{preview_id}/`
- 评估与主动选样：`projects/{project_id}/sample-evaluations/{run_id}/{attempt_id}/{sha}.json`、`projects/{project_id}/active-learning/{round_id}/media/{ordinal}.png`

| 队列 | 任务函数 | 触发 / 周期 | 职责 |
| :--- | :--- | :--- | :--- |
| **`export`** | `run_training_dataset` | 按需 | 冻结快照校验、原图拉取与 ZIP 物化 |
| **`ml.cpu`** | `run_sample_evaluation`、`run_round` | 按需 | 逐样本评估、主动选样推理与评分 |
| **`default`** | `check_policies` / `check_studies` / `maintain_evaluations` / `maintain_rounds` | Beat 60s / 10s / 60s / 60s | 自动策略巡检、搜索推进、孤儿回收与清理意图补偿 |
| **`cleanup`** | `purge_expired_previews`、`purge_observations` | Beat 60s / 3600s | 清理过期增强预览与过期观测事件 |

### 5.4 本地联调种子

按[在线训练执行器部署](/ops/deploy/docker-compose#_8-5-受控训练执行器-training-executor)备好镜像、权重与凭据后，在目标开发库运行：

```bash
cd apps/api
PYTHONPATH=. uv run python scripts/seed.py --profile online-training
```

创建 8 张已审核检测图（4 训练 / 4 验证）与初始数据版本（可重跑修复；默认 `demo` 不创建）。联调与排查见[本地开发](../tutorials/local-dev#在线学习与训练执行器联调-可选)与[模型回流链路排查](../how-to/debug-model-return)。

## 六、相关文档与 ADR

- [状态机总览](./state-machines) · [仓库地图](./repository-map) · [Inference Protocol v2](/plugins/protocols/inference-v2) · [内部 API 端点](/dev/reference/internal-api-endpoints)
- ADRs：[0076 模型身份](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0076-controlled-trained-model-identity.md) · [0078 观测日志](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0078-attempt-observability-and-redacted-logs.md) · [0079 逐样本评估](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0079-frozen-sample-evaluation.md) · [0080 谱系决策](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0080-model-lineage-and-decisions.md) · [0081 权重初始化](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0081-controlled-training-initialization.md) · [0082 串行搜索](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0082-budgeted-training-studies.md) · [0083 主动选样](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0083-human-reviewed-active-learning.md) · [0084 LibreYOLO 回流](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0084-qualified-libreyolo-model-return.md) · [0085 多边形分割训练](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0085-qualified-polygon-instance-training.md) · [0086 任务契约](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0086-canonical-task-data-contracts.md) · [0087 版本流](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0087-project-task-dataset-streams.md) · [0189 训练器扩展点](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0189-trainer-extension-point.md)
