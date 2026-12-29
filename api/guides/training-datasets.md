---
title: 在线学习与模型训练 API
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 在线学习与模型训练 API

## 基路径与权限速查

除训练总览、插件治理与执行器内部回报外，全部项目接口要求**项目负责人或 `super_admin`**；API Key 读操作需 `annotations:read` + `datasets:read`，写操作另需 `datasets:write`（后台执行持续复核创建者与原 API Key）。

| 模块 | 基路径 | 角色 / 鉴权 | 详细章节 |
| --- | --- | --- | --- |
| 训练数据版本 | `/api/v1/projects/{project_id}/training-datasets` | 项目负责人 / `super_admin` | [托管图片预检与构建](#托管图片预检与构建) |
| 项目任务数据集流 | `/api/v1/projects/{project_id}/task-datasets` | 项目负责人 / `super_admin` | [项目任务数据集与版本筛选](#项目任务数据集与版本筛选) |
| 人工主动选样 | `/api/v1/projects/{project_id}/active-learning-rounds` | 项目负责人 / `super_admin` | [人工主动选样 API](#人工主动选样-api) |
| 逐样本评估 | `/api/v1/projects/{project_id}/sample-evaluations` | 项目负责人 / `super_admin` | [逐样本评估 API](#逐样本评估-api) |
| 训练总览 | `/api/v1/training` | `project_admin` / `super_admin` | [训练总览 API](#训练总览-api) |
| 训练实验 | `/api/v1/projects/{project_id}/training-runs` | 项目负责人 / `super_admin` | [训练实验 API](#训练实验-api) |
| 参数搜索 | `/api/v1/projects/{project_id}/training-studies` | 项目负责人 / `super_admin` | [参数搜索 API](#参数搜索-api) |
| 原生增强预览 | `/api/v1/projects/{project_id}/training-previews` | 项目负责人 / `super_admin` | [原生增强预览 API](#原生增强预览-api) |
| 训练配方与克隆 | `/api/v1/projects/{project_id}/training-recipes` | 项目负责人 / `super_admin` | [项目训练配方与克隆](#项目训练配方与克隆) |
| 模型注册、部署与谱系 | `/api/v1/projects/{project_id}/{trained-models,model-releases,model-lineage}` | 项目负责人 / `super_admin` | [模型注册、部署与发布](#模型注册、部署与发布) |
| 自动训练策略 | `/api/v1/projects/{project_id}/learning-policy` | 项目负责人 / `super_admin` | [自动训练策略](#自动训练策略) |
| 训练节点配置 | `/api/v1/admin/training/nodes` | 仅 `super_admin` | [训练节点配置与受限数据通道](#训练节点配置与受限数据通道) |
| 训练器插件治理 | `/api/v1/admin/trainer-plugins` | 仅 `super_admin` | [训练器插件治理 API](#训练器插件治理-api) |
| 执行器内部回报 | `/api/v1/internal/training` | `X-Training-Executor-Token`（无用户凭据） | [实际训练成员回执](#实际训练成员回执) |

执行器部署与成员回执验收见[生产部署](/ops/deploy/docker-compose#5-实际训练成员回执的部署验收)，存储归属与 `storage-pin` 恢复边界见[一致备份与隔离恢复演练](/ops/deploy/storage-recovery)。

## 训练数据版本

基路径 `/api/v1/projects/{project_id}/training-datasets`（删除与 `storage-pin` 需 `datasets:write`）：

| 方法 | 路径后缀 | 行为 |
| --- | --- | --- |
| POST | `:preflight` | 校验范围并冻结候选，返回 `ready`、`digest`、`classes`、`summary`、`issues`、`excluded` |
| POST | 空 | 携带 `name`、UUID `request_id`、`preflight_digest` 与相同选择排队构建，返回 `202`（摘要变化返回 `409`） |
| GET | 空 | 纯游标分页列表（`limit` 默认 20/≤100、`cursor`、`include_total`，返回 `{items, next_cursor, has_more, total}`；不含完整 manifest），支持 `q`（≤120 字面匹配）、`status`、`task`、`task_dataset_id`、`created_from`/`created_to`（UTC `YYYY-MM-DD`，起止均含整天） |
| GET | `/{version_id}` | 完整清单；`include_manifest=false` 仅读摘要 |
| POST | `/{version_id}/retry` | 对 `failed`/`cancelled` 重试同一快照，返回 `202` |
| GET | `/{version_id}/download` | 就绪且对象可用时签发 10 分钟 `url` 与包 `sha256` |
| POST | `/{version_id}/storage-pin` | 显式核验并固定历史保留副本，返回 `200` |
| DELETE | `/{version_id}` | 删除无引用终态版本，同事务落存储清理意图，返回 `204` |

- **任务与契约**：`task` 为 `detect`（默认，取 `bbox`）或 `segment`（取 `region`），旧别名输入兼容、输出规范化。检测与简单多边形桥接（`ultralytics-simple-polygon-1`：单简单多边形、≤512 顶点/实例、≤300 实例与 ≤8,192 顶点/图，拒孔/多部件/自交）使用 schema 3（`format=ultralytics-yolo`）；原生掩码桥接（`bridge=ultralytics-instance-rle-1`）使用 schema 4（`format=aap-instance-rle`、`geometry=instance-mask`）。父版本须同任务且契约兼容（否则 `422`）。
- **选择模式**：`mode=reviewed` 或 `manager_confirmed`（须显式传 `task_ids`，`confirmed_negative_ids` 为其子集）；可选 `seed`、`validation_fraction`、`batch_id`、`parent_id`、`dataset_id`、`dataset_filter`。通过 `POST /api/v1/async-jobs/{async_job_id}/cancel` 取消构建；旧执行未退出前重试 / 删除返回 `409 execution_stopping`。
- **删除语义**：版本与终态实验删除均先在 DB 事务移除业务记录并写带完整存储归属的清理意图，提交后异步清理对象（`maintain_evaluations` 重试），不受项目删除影响；归属为空的旧记录须先 `storage-pin`。

### 托管图片预检与构建

- **托管原件**：沿任务已登记的 `DatasetAsset` 或独立 `TaskOriginal` 保存位置完整读取并校验 SHA-256、字节数与解码（支持 JPEG/PNG/WebP/BMP/TIFF，按 EXIF 检查逻辑尺寸；单图 ≤256 MiB / 1 亿像素，每版本 ≤20,000 张 / 20 GiB）。新快照声明 `managed_original_contract=1`，样本固定 `original={schema:1, owner_kind, content_id, sha256, size_bytes, location_id}`；构建优先读版本保留副本，缺失才回源，旧版本缺原件身份且副本缺失以 `original_input_unrecorded` 拒绝。
- **原地引用图片**：预检 `summary` 增加 `reference_samples` 与 `original_copy_bytes`，选中引用问题的逐项报告可附 `dataset_id`/`dataset_item_id` 定位样本。新快照固定 `asset_source_contract.schema=1`、`asset_reference.schema=1` 与 `source_lineage_contract={schema:1, scope:accepted-reference}`（不含宿主路径 / 凭据 / 节点名）；Worker 须有自身节点读取 anchor，源变化直接失败。
- 图片、原生掩码与 ZIP 写入后均完整读回核验，不符保留 `training_output_mismatch` 且不发布 `ready`。

### 固定存储归属与历史版本核验

- 新版本排队前固定已登记平台位置、配置 / 绑定代次、端点身份、桶与版本前缀；不因当前 `training_bucket` 变化切换，端点身份变化返回 `409`。
- 历史 `storage_ref` 为空的版本不静默接管，须调用 `POST /{version_id}/storage-pin`（无请求体，仅限 `ready/failed/cancelled` 且无活跃构建）：
  - 仅在已登记 legacy A 位置 + 部署 training 桶核验，只读整个固定前缀、核对对象集合、独立输入 SHA / 大小与已发布 ZIP（`legacy_content_identity_unproven` 表示缺独立证据）。
  - 预算：≤100,000 对象、≤64 GiB 实际读取、600s 协作截止；每 API 进程共享 1 个核验名额（忙返回 `429`）。读取后复核权限、版本与 legacy 位置一致才保存；已有归属幂等返回 `200`。

### 按数据集筛选定义冻结

预检与创建可传 `dataset_filter`（沿用[数据集组合筛选](datasets.md#组合筛选与个人动态视图)，须同时传已关联当前项目的 `dataset_id`；不接受个人视图 ID / 分页 / 布局）。非法字段 / 范围 `422`，无效或未关联数据集 / Scene / 来源 `404`。服务端与工作台共用同一 PG 语句快照先筛任务再应用 `batch_id`/`task_ids`（范围外显式任务 `404`），将 `dataset_selection` 写入预检摘要与 snapshot；创建前匹配成员或合格内容变化返回 `409`，创建后不再随视图变化重算。

### 项目任务数据集与版本筛选

基路径 `/api/v1/projects/{project_id}/task-datasets`：
- `GET /`：返回 `items`（可空流 `id`、`project_id`、规范 `task`、`status_counts`、`version_count`、`pending_membership_count`、`latest_ready_version`、六项 `capabilities`：`create_version / qualified_training / overview_statistics / task_statistics / sample_preview / semantic_comparison`）及项目级 `pending_membership_count`、`unrecognized_version_count`。
- `GET /unrecognized-versions`（`limit` 1–100，默认 20）：只读诊断无法识别冻结契约的行（`id/name/status/created_at/raw_task/error_code/reason`）。
- 原版本列表新增 `task` 与 `task_dataset_id` 筛选（同时传入须一致，否则 `422`；跨项目 `404`），响应增加可空 `task_dataset_id`、`version_ordinal`（任务流内递增且删除不复用）与 `contract_profile`。SDK：`client.task_datasets.{list,unrecognized_versions}`，CLI：`yoao learning task-datasets`。

### 冻结数据洞察

就绪版本只读 GET 接口（未就绪 `409`，跨项目 / 非成员 `404`）：

| 路径后缀 | 参数与返回 |
| --- | --- |
| `/{version_id}/insights` | 统计、`contract_profile`、`adapter`、`capabilities`、`evidence` 与 `task_statistics`（detect 含 6 档宽高、20×20 中心/尺寸与每图目标分布；segment 含 `known_instances`/`polygon_area_sum`） |
| `/{version_id}/insights/classes` | 类别频次；`search`、`order_by=index\|instances\|images`、`split=train\|val`、纯游标分页 `limit`（默认 25/≤100）、`cursor`、`include_total` |
| `/{version_id}/insights/compare` | 传同项目就绪 `baseline_id`，按唯一内容 SHA 返回方向性变化、`source_comparison_status=complete\|partial\|unavailable` 与 `validation_comparison_basis=canonical-profile-validation-1`（跨任务 `422 task_mismatch`，契约不兼容 `422 data_contract_mismatch`） |
| `/{version_id}/insights/samples` | 先筛选后纯游标分页（`limit`/`cursor`/`include_total`）；`class_index`、`split`、`kind`（`all\|positive\|negative\|excluded\|unavailable`）、`baseline_id`、`change`（非 `all` 须传基线）、`content_sha256`（64 位小写 hex） |
| `/{version_id}/insights/samples/{task_id}` | 冻结标签（`bbox` 或 `polygon`，`limit` 500/≤1000）与 `source_lineage={kind,status,reasons,evidence,managed_evidence}` |
| `/{version_id}/insights/samples/{task_id}/media` | 认证二进制读取冻结成员（校验大小与 SHA，不回退可变源）；`preview=true` 返回最大边 1,600px PNG |
| `/{version_id}/insights/samples/{task_id}/masks/{annotation_id}` | 返回冻结原生掩码 canonical RLE、来源 annotation 版本与像素摘要 |

未知标注不计作零实例或负样本；`compare` 的重叠变化计数不可相加；另一侧 `unknown_contents > 0` 时差集不证明内容缺席。

## 人工主动选样 API

基路径 `/api/v1/projects/{project_id}/active-learning-rounds`（写操作需 `datasets:write`）：

| 方法 | 路径后缀 | 行为 |
| --- | --- | --- |
| GET | `/pool` | 合格图片元数据（`limit` 2–32，默认 32） |
| POST | `:preview` | 媒体 / 历史排除 / 模型资格检查，返回 `preview_digest` 与独立候选 |
| POST | 空 | 携带 `request_id`、`name`、`preview_digest` 与相同选择创建轮次，返回 `202` |
| GET | 空 / `/{round_id}` | 分页列表（≤100）/ 固定规格、预算、当前尝试与最近 20 次尝试 |
| POST | `/{round_id}/{cancel,retry}` | 保存取消意图等待停止确认 / 原窗口内恢复 `lost`/`failed` |
| GET | `/{round_id}/attempts/{attempt_id}/report` | 重验完整证据与固定排序报告 |
| GET | `/{round_id}/candidates` · `/{ordinal}/image` | 最多 32 个候选状态与证据 / 认证读取 0 基保留 PNG |
| GET / POST | `/{round_id}/{decisions,feedback}` | 读取或幂等提交 `accept\|reject` 决策（接纳创建草稿批次）/ 追加当前人工作业与评估快照 |

- 规格预算：`sample_task_ids` 2–32 去重、`batch_size` 1–16、`max_inference_dispatches` 1–96、`max_review_tasks` 2–32（≥`2*batch_size`，独立候选 ≥`2*batch_size`）、`confidence` 默认 0.1、`nms_iou` 默认 0.7。单图 ≤16 MiB / 1600 万像素，总原图 ≤128 MiB，保留历史 ≤256 项 / 16 MiB JSON。
- 新轮次声明 `original_contract=1` 固定原件归属与后台 Key proof 指纹；旧缺原件记录在重建 PNG / 新增接纳时返回 `409 original_input_unrecorded`。仅完整 `succeeded` 报告允许决策；反馈最多附 4 个 `{evaluation_id, attempt_id}`，`efficiency_claim=false`。当前无轮次删除 API，源对象删除检查 `active_learning_reference`。

## 逐样本评估 API

基路径 `/api/v1/projects/{project_id}/sample-evaluations`（SDK：`client.sample_evaluations`，CLI：`yoao learning evaluations`）：

| 方法 | 路径后缀 | 行为 |
| --- | --- | --- |
| GET | `/qualification` | 指定 `model_version_id`、`deployment_id`，校验固定部署与实际推理 profile |
| POST / GET | 空 | 冻结 1–32 个 `val` 成员创建评估（`202`）/ 分页列表（≤100） |
| GET | `/{evaluation_id}` | 固定设置、进度与全部尝试 |
| POST | `/{evaluation_id}/{cancel,retry}` | 停止意图 / 未过期 `lost`/`failed` 新尝试 |
| GET | `/{evaluation_id}/attempts/{attempt_id}/report` | 核验存储与完整证据返回固定报告 |
| GET | `/{evaluation_id}/attempts/{attempt_id}/samples` | 按 `class_index`、`error`、`confidence_{min,max}` 筛选分页（默认 12/≤100） |
| GET | `/{evaluation_id}/attempts/{attempt_id}/samples/{ordinal}/{image,source}` | 认证读取冻结 PNG / 核对当前源任务与图片标签变化 |
| GET | `/compare` | 传 `left_id`、`right_id` 在兼容基准与阈值下比较当前尝试 |
| DELETE | `/{evaluation_id}` | 删除已确认结束的终态评估，返回 `204`（存储失败 `503 cleanup_pending`） |

- 规格：`role=validation_selection`（默认）或 `held_out_test`（须 `held_out_confirmed=true` 且拒绝与候选训练 / 验证 SHA 重叠）；默认 `confidence=0.25`、`matching_iou=0.5`、`nms_iou=0.7`。评估器固定 `aap-detection-greedy` r1（报告固定阈值 TP/FP/FN/P/R/F1，不声称 AP/mAP）。上限：单图 ≤200 真值 / ≤100 预测、总真值 ≤2,000、原图 ≤16 MiB / 1600 万像素、推理响应 ≤256 KiB、报告 ≤8 MiB / 500,000 节点；24h 恢复窗口。
- `source` 按保存位置严格核验当前原件（≤16 MiB / 1600 万像素），不新增 `tasks:read` 权限，凭据失效 `403`、原件或门禁变化 `409`。

## 训练总览 API

基路径 `/api/v1/training`（活跃 `project_admin` / `super_admin` + `annotations:read` + `datasets:read`，仅统计当前可管理项目）：
- `GET /catalog`：受控框架、基础权重（含 `model_family/model_size/compatible/unavailable_reason`）、共享资源、执行器与心跳。`compatible` 离线时为 `null`；节点须声明已校验 SHA 缓存方就绪。
- `GET /projects`：按 `search` 与纯游标分页（`limit`/`cursor`/`include_total`）返回 `can_prepare_dataset`（仅结构资格）、`ready_dataset_count` 与活跃实验数。
- `GET /runs`：`state=active|finished|failed|all`（`failed` 含 `lost`）、可选 `framework`/`project_id` 筛选与纯游标分页；沿用失联对账。

## 训练实验 API

基路径 `/api/v1/projects/{project_id}/training-runs`：

| 方法 | 路径后缀 | 行为 |
| --- | --- | --- |
| GET | `/catalog` · `/parameter-schema?framework=...&base_model=...` | 框架 / 权重 / 执行器状态与完整参数 schema 身份 |
| POST | `:preflight` · 空 | 校验就绪数据与参数（`parameters` 或 `configuration` 二选一），创建返回 `202` |
| GET | 空 / `/{run_id}` | 纯游标分页列表（支持 `q/status/task/framework/created_{from,to}` 与 `limit/cursor/include_total`，`failed` 不含 `lost`）/ 详情（含顶层 `registered_models` 与 `registration_eligibility`） |
| GET | `/{run_id}/events` | 传 `attempt_id`、`after`（≤100 条）或 `latest=true`（最近 100 条） |
| GET | `/{run_id}/attempts/{attempt_id}/evaluation` | 完整核验 ≤8 MiB 最终评估报告与分类别纯游标分页（`limit` 1–100，默认 50，`cursor`、`include_total`） |
| GET | `/{run_id}/attempts/{attempt_id}/{telemetry,logs}` | 近期采样（≤120）与脱敏日志（`after`/`before` 互斥，≤120）；原始观测保留 7 天（每执行 ≤720 采样 / ≤512×2048B 日志块） |
| GET | `/{run_id}/recovery` | 续训资格、检查点轮次与环境 / 在线状态 |
| POST | `/{run_id}/{cancel,resume,storage-pin}` | 取消 / 续训 / 显式核验固定历史终态实验产物 |
| GET | `/{run_id}/attempts/{attempt_id}/artifacts/{name}/{download,content}` | 普通产物签 10 分钟 URL；日志返回认证相对路径 + 脱敏 SHA，经 `content` 认证下载（原日志 ≤8 MiB） |
| DELETE | `/{run_id}` | 删除终态实验并落清理意图，返回 `204` |

- **框架与参数**：
  - 受控框架：`ultralytics`（YOLOv8 / YOLO11 / YOLO26 `n/s/m/l/x` 检测与分割）与 `libreyolo`（YOLO9 `t/s/m/c` 检测）。
  - 旧六参数范围：`epochs` 1–1000、`batch` 1–64、`imgsz` 128–1280（32 倍数）、`lr0` (0, 0.1]、`seed` 0–2147483647、`patience` 0–1000。新 Ultralytics 与分割实验须提交完整 `configuration: {schema_id, schema_digest, values}`（`mixup` 为 LibreYOLO `mixup_prob` 别名，互斥），成功提交核验 `native-config.json`。
  - 状态：`queued / preparing / training / evaluating / uploading / cancelling / lost / succeeded / failed / cancelled`（`lost` 仍占租约）。
  - 评估对比描述符：检测 r1，分割 r2（保留 `(B)`/`(M)` 后缀）；LibreYOLO 原生 precision/recall 别名不入常规摘要，负哨兵转 `null`。
  - 观测 ETA 至少需 3 个同增强阶段完整周期（排除首周期）；CUDA OOM 仅按异常类型判定。
- **执行器内部接口**（`/api/v1/internal/training`，`X-Training-Executor-Token`）：
  - 训练：`claim`、`attempts/{attempt_id}/{heartbeat,uploads,checkpoints,observations,finish,recover}`（每批 observations ≤12 采样 / ≤32 日志块 / ≤128 KiB JSON；含 `executor_protocol: 2` 与 `supported_configs` 握手；心跳 `runtime.discovered_local_plugins` 上报本地包摘要，`claim` 响应返回 `approved_local_plugins` 并在认领时复核 DB `enabled`、资格证据、节点范围与实时 `approved_artifact` 摘要）。
  - 预览：`previews/{claim,{preview_id}/heartbeat,{preview_id}/uploads,{preview_id}/finish,{preview_id}/recover}`（`purpose=augmentation-preview`，资源 `augmentation-preview/cpu-0`；强校验槽位与用途归属，跨槽或非预览凭据返 `403`；`previews/claim` 同样复核训练器状态、资格证据、节点范围与本地制品摘要，并同步 `approved_local_plugins`）。
  - 试训与受限数据通道：`trials/{trial_id}/{heartbeat,finish,recover}`（训练器插件自动试训执行器回报）；`channel/{probe,inputs/{grant_token},uploads/{grant_token}}`（远端训练节点受限输入与上传数据通道）。

### 实验产物归属与历史核验

- 新实验在创建事务固定 `projects/{project_id}/runs/{run_id}/` 归属（续训复用），输入数据包、初始化权重与输出可位于不同桶。
- 历史归属为空时可查元数据与收尾，产物读写 / 派发 / 续训 / 注册拒绝；显式核验 `POST /training-runs/{run_id}/storage-pin` 仅接受实验及全部执行均为 `succeeded/failed/cancelled` 且无租约（`lost` 不满足），按已保存上传与发布记录核验完整前缀（含按当前规则重算脱敏日志匹配），与数据版本核验共享每进程 1 个名额（≤10,000 次执行 / ≤100,000 对象 / ≤64 GiB / 600s 截止）。

## 参数搜索 API

基路径 `/api/v1/projects/{project_id}/training-studies`：
- `POST :preview` → 返回 `plan` 与 `preview_digest`；`POST /` 带 `preview_digest` 创建搜索与子实验（`202`）；`GET /`（≤100）；`GET /{study_id}`（计划、`accounting`、`rankings` 与各试验）；`POST /{study_id}/cancel`。
- 请求含 `base`（完整 `configuration`）、`grid`（≤10 键，每键 1–20 去重值，全部笛卡尔组合校验）、`objective`（`metrics/mAP50-95`、`metrics/mAP50`，Ultralytics 另含 `precision/recall`，LibreYOLO 另含 `mAP75/AR100`）、`direction="maximize"`、`budgets`（`max_trials` 1–20、`max_planned_epochs` 1–20,000、`max_native_seconds` (0, 604,800]）。
- 活动子实验预留 `reserved_seconds`，带有效 fence 的终态 `native_accounting`（`exact|not_started|unknown`）释放余量；存在 `unknown_attempt_ids` 时阻断新试验与续训。当前无搜索删除 API。

## 原生增强预览 API

基路径 `/api/v1/projects/{project_id}/training-previews`（每项目 ≤3 个活跃预览，结果 24h 过期）：
- `GET /capabilities`、`POST /`（`202`，`seed` 0–2147483647、`epoch` 1 基、`count` 1–4，仅限合格 Ultralytics YOLO11 检测）、`GET /{preview_id}`、`POST /{preview_id}/storage-pin`、`POST /{preview_id}/cancel`、`DELETE /{preview_id}`（保留至 60s PUT 窗口关闭）、`GET /{preview_id}/images/{index}`（0–3 认证私有流，每次完整校验 PNG 字节与尺寸）。

### 实际训练成员回执

- 版本 manifest 含完整 `samples` 时，新 Run 将 `input_contract`（`schema:1`、`policy_digest`、`members_digest`、`counts.{train,val}`）固定入 `config` 及摘要；仅声明匹配 `input_receipt_policy_digest` 的执行器可领取。
- 成功执行的 `manifest.json` 须包含 `input_membership`（来自原生加载器，允许重排，拒绝遗漏 / 额外 / 重复 / 跨划分 / 根外路径），服务端在发布成功与释放租约前完整核验字节、摘要与集合，不符返回 `422`。

### 辅助产物归属与历史核验

新预览、逐样本评估与主动学习轮次均在创建事务固定独立输出根前缀；归属为空时物理读写返回 `409`。显式核验接口（无请求体，需 `datasets:write`，仅查 legacy A + 部署 training 桶，共享每进程 1 个名额及 100,000 对象 / 64 GiB / 600s 预算）：

```text
POST /api/v1/projects/{project_id}/training-previews/{preview_id}/storage-pin
POST /api/v1/projects/{project_id}/sample-evaluations/{run_id}/storage-pin
POST /api/v1/projects/{project_id}/active-learning-rounds/{round_id}/storage-pin
```

预览另限 4×24 MiB PNG 与 8 MiB 报告，须终态且无 CPU 租约 / PUT 窗口到期；评估与选样最多 10,000 次尝试，历史尝试仅接受终态或已清空 claim 的封存 `lost`。

## 项目训练配方与克隆

基路径 `/api/v1/projects/{project_id}/training-recipes`：
- `GET /`（默认排除归档，`include_archived=true` 包含）、`POST /`（`201`）、`GET /{recipe_id}?revision_id=...`、`GET /{recipe_id}/revisions`、`POST /{recipe_id}/revisions`（`expected_head_revision` CAS）、`POST /{recipe_id}/archive?expected_head_revision=N`、`POST :resolve`（无数据解析生效值差异）、`GET /clone/{run_id}?attempt_id=...`。
- 来源二选一：完整 `configuration` 或已验证成功的 `source_run_id`（+ 可选 `source_attempt_id`）；修订不可变，保存解析结果、基础权重 ID/SHA、镜像与定义身份。训练预检 / 创建 / 自动策略可携带 `origin: {kind:"recipe"|"clone", ...}` 追溯来源（自动策略要求完整配置与所选修订完全一致，不随新 head 自动升级）。

### 项目模型权重初始化

- `GET /projects/{project_id}/training-runs/initialization-sources/{model_id}?framework=...&base_model=...&dataset_id=...` 检查同项目成功 Ultralytics 权重资格（`storage_verified=false` 仅元信息检查）。
- 预检 / 创建 / 解析 / 策略可传 `initialization: {kind:"trained_model", model_version_id, source_digest}`（省略或 `{kind:"catalog"}` 用目录权重）：要求完整 `configuration`、相同框架版本 / 家族 / 规格 / 任务、完全一致的原生类别顺序、锁定运行时组合及权重 ≤2 GiB；预检、创建与首次领取完整核验权重与评估对象，首次从第 0 轮重置优化器 / 调度器 / EMA（在 `native-config.json` 提交 `evidence.initialization`），续训优先本实验检查点。

## 模型注册、部署与发布

基路径 `/api/v1/projects/{project_id}`：

| 方法 | 路径后缀 | 行为 |
| --- | --- | --- |
| POST / GET | `/trained-models` | 注册同项目成功权重（`201`，同执行仅可注册 1 次）/ 纯游标分页筛选（`q`、`framework`、`created_{from,to}`、`archive=exclude\|include\|only`、`limit/cursor/include_total`） |
| GET / POST / GET | `/trained-models/{version_id}` · `/deploy` · `/download` | 详情 / 指定 `registry_id` 校验安装并试用 / 签发权重下载 URL |
| GET / POST | `/model-releases` | 当前选择（`current_releases` 与检测默认 `current_release`）、`generation` 与历史 / 按 `expected_generation` + `sample_confirmed=true` 发布、回退（`rollback_from_id`）或清除 |
| GET | `/trained-models/{version_id}/deployments/{deployment_id}/mask-content/{shape_index}` | 认证读取分割模型试用实例 RLE |
| GET | `/model-lineage/{kind}/{node_id}` | 单跳谱系与可选 `relation` 游标分页（`kind`: `dataset/run/attempt/model/deployment/release/recipe/recipe_revision/evaluation`；`model` 的 `predictions` 最多统计 1,000 条） |
| GET / POST | `/trained-models/{version_id}/decisions` | 候选处置历史（`before` 游标）/ 幂等追加 `active\|research\|declined\|archived` + 说明（1–2,000 字符），不改项目发布 |

- **发布与任务隔离**：`POST /model-releases` 与 `GET /model-releases` 的 `task` 默认 `detect`，分割显式传 `segment`；无实际变更返回 `409`。`/preannotate` 接受 `model_id="trained:<uuid>"`、`project-release`（检测）或 `project-release:segment`（分割），支持整图与 `input.mode="crop"`，入队即冻结权重、类别绑定、部署与 `inference_runtime`（区分不可变训练版本 `framework_version` 与实际推理运行时；旧引用仍按原训练版本推理）。
- **受管安装**：Ultralytics 经 `/managed-models`（Bearer）原子安装并校验 SHA / 类别 / 框架版本；LibreYOLO 仅接受合格 YOLO9 `t/s/m/c` 检测最佳权重（独立插件实例），逐样本评估与主动学习仍拒绝 LibreYOLO。模型通过来源 `run_id`/`attempt_id` 解析存储归属（旧来源实验须先 `storage-pin`）。

## 自动训练策略

基路径 `/api/v1/projects/{project_id}/learning-policy`（`task` 默认 `detect`，分割须显式传 `segment` 且带完整 `configuration`、同任务父版本与合格基础模型）：
- `GET /`、`PUT /`（`expected_revision` CAS，首建 0）、`POST /disable?expected_revision=N`（训练目录不可用时也可关闭）、`POST /check`（立即对账）、`GET /triggers`（分页历史）、`DELETE /`（仅限已关闭且无活跃触发 / 实验引用）。
- 仅纳入已审核数据；关闭、撤权或目录 / 镜像 / 权重 / schema 变更暂停后续触发；训练成功不自动注册或发布模型。各任务修订与基线独立，项目级串行限制仍生效。

## 训练文件的新分配位置

training 新分配经[存储用途映射](./storage-locations#训练文件用途切换)切换至默认位置或已登记全局 S3，五类 owner 各自固定，删除后由 `TrainingStorageDeletion` 保留原前缀。
- 新 schema2 在原 11 字段外增加 `key_prefix`（外部受控根 `_aap_managed/training/`，≤266 Unicode 字符 / 707 UTF-8 字节）；旧 schema1 与 `verified-retained` 保持，旧 NULL 仅在 legacy A 经 `storage-pin` 核验。
- 带根初始化权重仅派发给 `runtime_identity.training_saved_prefix_schema>=2` 的监督器（缺字段按 1 处理）。部署与九桶恢复边界见[部署说明](/ops/deploy/storage-recovery#训练文件用途切换的部署顺序)。

## 训练节点配置与受限数据通道

基路径 `/api/v1/admin/training/nodes`（仅 `super_admin`）：

| 方法 | 路径后缀 | 行为 |
| --- | --- | --- |
| GET | 空 | 列出已登记训练节点、槽位状态（区分已登记、已安装、已上线、可领取）、在线槽位 `execution_modes` / `discovered_local_plugins` 与活跃令牌摘要 |
| POST | `/provision` | 为本机、已配对远端节点（传 `remote_node_id`）或手动模式生成规范资源标识（`<node>/<GPU-UUID>`、`<node>/cpu-N`、`<node>/augmentation-preview/cpu-0`）并按节点、用途（`training`/`preview`）与物理设备槽位签发受限令牌（平台仅存校验摘要，不向节点下发租约签发密钥） |
| GET | `/{node_id}/data-channel` | 查询训练节点当前解析的传输模式（`colocated` / `direct_url` / `ssh_data_channel` / `blocked`）与自动受限隧道状态 |
| POST | `/{node_id}/revoke` | 撤回目标节点或槽位令牌，立即阻断后续心跳、领单与产物上传 |

- **严格槽位归属与单预览约束**：每个训练槽独立维护状态目录，单节点仅允许一个 CPU 预览槽位；槽位序号不可替代物理 GPU UUID。执行器领单、续租、上传、完成与恢复均校验节点与槽位归属，跨槽或跨用途请求一律拒绝。
- **远端训练节点复用一次性配对与自动受限通道**：远端训练节点统一复用 `/api/v1/admin/remote-nodes/*` 一次性配对的节点密钥（不再手工提交 SSH 密码/私钥、存储地址或手工 `authorize`/`disconnect` 数据通道表单）；主机指纹漂移立即触发 `fingerprint_mismatch` 暂停操作，解除配对立即断开通道与槽位授权。平台按实际执行位置优先使用直连预签名 URL（`direct_url`），仅当直连不可达时才在已配对节点自动建立随机临时端口（`0`）的受限反向隧道完成领单、续租、按冻结清单增量拉取样本及回传检查点与产物（缓存命中仍校验归属、摘要与加载成员）。网络中断在原租约有效期内可续传，超租约按规则停工并保留日志、检查点与未决租约，重连核对原尝试与物理进程后再决定补传、恢复或拒收迟到结果。

## 训练器插件治理 API

基路径 `/api/v1/admin/trainer-plugins`（仅 `super_admin`，同事务审计；SDK `client.trainer_plugins`，CLI `yoao plugins trainer`）。平台强制「发现不等于资格」并采用唯一自动核验入口（已移除手工 `POST /` 注册与 `POST /{plugin_id}/qualify` 资格提交接口）：在线执行器通过心跳 `runtime.discovered_local_plugins` 动态上报本地 `yoao-trainer/v1` 包的入口、锁文件、清单与整包 `package_digest`（无需 `local-plugins.json` 或重启执行器）；管理员选择容器镜像或节点已发现本地包后发起执行器试训，自动复用 `yoao-trainer/v1` 运行 `describe`、`validate-config` 与断网只读固定样本真实 `train`（本地包路径无需 Docker；试训产物禁止发布且不自动启动正式训练；`default` 安全档位可自动启用，`strict` 档位须显式启用）。试训通过后平台持久化节点范围绑定的 `approved_artifact`，并在正式训练与预览认领响应中同步 `approved_local_plugins`，认领前复核 DB `enabled`、资格证据、节点归属与磁盘/心跳实时摘要：

| 方法 | 路径后缀 | 行为 |
| --- | --- | --- |
| GET | 空 | 按可选 `status`、`include_retired` 列出插件（含只读投影、`capabilities_digest` 与 `approved_artifact`） |
| GET | `/{plugin_id}` | 读取详情、能力快照、`approved_artifact` 与资格状态 |
| POST | `/trials` | 针对容器镜像（自动解析或锁定 `@sha256:...`）或在线执行器发现的本地包发起自动试训核验，返回 `202` |
| GET | `/trials` | 按可选 `plugin_id` 与 `limit` 列出近期试训作业 |
| GET | `/trials/{trial_id}` | 查询试训进度、阶段日志、核验证据与落库插件记录 |
| POST | `/trials/{trial_id}/cancel` | 取消排队或运行中的试训作业 |
| POST | `/{plugin_id}/trials` | 针对已登记或候选版本训练器原地重试试训，返回 `202` |
| POST | `/{plugin_id}/enable` | 携带 `expected_revision` 启用已核验插件（未核验 `422`；同 `framework_id` 仅 1 个活跃；在途及待恢复任务阻断切版） |
| POST | `/{plugin_id}/disable` | 携带 `expected_revision` 停用，阻断新实验，不影响历史运行与模型 |
| POST | `/{plugin_id}/retire` | 携带 `expected_revision` 不可逆退役已停用插件（存在在途或待恢复任务时阻断），保留审计与血缘 |
