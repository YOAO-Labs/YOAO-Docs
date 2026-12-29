---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 预标注流水线（Prediction Pipeline）

AI 预标注以 `async_jobs(kind=batch_predict)` 作为用户可见任务真值，以 `predictions` / `failed_predictions` 保存可采纳候选与失败项（决策依据：[ADR-0014](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0014-prediction-jobs-table.md)）。

- **分层与派发**：`application/preannotation_execution.py::run_preannotation` 持有作业/资源生命周期与最终写回；模型阶段图、ROI、上下文与二次推理逻辑位于 `yoao_inference.{execution_pipeline,execution_context,roi,secondary}`，统一经不可变 `ModelExecutionPort` 调用 [Inference 私有执行协议](/api/guides/inference-runtime)。HTTP 经 `BatchPredictionDispatcher` 派发至 `workers/tasks.py::batch_predict`（保留原注册名与设备队列）。
- **逐帧持久化结算**：帧模式在同 Session 读取任务帧数，交由 `workers/frame_preannotate.py` 按冻结段 ID 分段执行；Jobs 在受理事务保存帧段 ID 与派发信封，每段写入一份聚合回执，末段回执与 Job 终态同事务提交（不依赖 Celery chord 结果或 Redis 进度缓存，避免写锁延期丢兄弟段；旧缓存过期且无法证全时标 `frame_segment_receipts_unavailable`）。分帧派发前的重置和普通图片提交、取消的并发边界可在隔离工作区运行以下测试。

```bash
pnpm dev:worktree -- exec --mode test -- sh -c 'cd apps/api && .venv/bin/python -m pytest tests/test_prediction_commit_boundary.py'
```

## 状态机

<ExcalidrawDiagram
  src="/diagrams/shared/ai/batch-predict-job-lifecycle.svg"
  alt="Celery 队列执行边界与 AsyncJob pending、running、completed、failed、cancelled 五态的真实关系"
  caption="作业五态；图中 worker 建档分支适用于旧单阶段请求，预建请求的排队期为持久化 pending"
/>

| 状态        | 何时进入                                                                                 | 关键字段                                                                             |
| ----------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `pending`   | API 预建作业并先提交再派发；旧单阶段请求由 worker 建档后瞬时进入                         | `created_at`, `payload.prompt`, `payload.ml_backend_id`, `payload.execution_scope`   |
| `running`   | worker 认领预建作业或建档后提交，开始实际执行                                            | `started_at`, `celery_task_id`, `progress_pct`                                       |
| `completed` | 无可处理 task，或至少一题成功；可同时有 `failed_count > 0`                               | `completed_at`, `result.success_count`, `result.failed_count`                        |
| `failed`    | 未认领时派发失败、全部子项失败，或 worker 根任务未捕获异常 / 失败 signal                 | `completed_at`, `error_message`                                                      |
| `cancelled` | pending 可直接取消；运行中先记 `payload.cancel_requested`，worker 在下一处理边界协作收敛 | `completed_at`、已提交成功/失败/跳过计数；持久批量另带 `result.batch_result_scope`   |

- `cancel_requested` 是 `running` 上的 payload 标记（非第六态）；`revoke(terminate=False)` 不会立即跳到 `cancelled`。
- 持久图片批量任务取消时，按该次执行已提交的成员和写入回执结算。最终结果保留费用、失败重试范围以及已写入的候选。冻结范围内尚未完成的成员计入跳过数。
- 单题 backend 5xx/timeout 记为 `FailedPrediction`，全部失败才使根 job 进入 `failed`。
- `retry-failed` 创建独立 `kind=prediction_retry` 作业，不把原 job 重置为 `pending/running`。每日清理仅删按 `created_at` 过期的终态行。

## 端到端时序

<ExcalidrawDiagram
  src="/diagrams/shared/ai/ai-preannotation-handoff.svg"
  alt="FastAPI 先提交持久预标注作业再入队，worker 认领同一作业、经服务池推理并保存候选，再由 owner 人工接管"
  caption="批量预标端到端主链，共享同一份 canonical 可编辑资产"
/>

- **先提交再派发**：HTTP 统一先提交 `AsyncJob`，再以该 UUID 作为 Celery task ID 入队；派发异常仅将仍为 `pending` 的行原子置 `failed`。普通图片在受理事务固定输入清单成员，排队后新增任务不进入原作业。
- **实时推送**：前端订阅 `project:{id}:preannotate`（项目高频进度）与 `global:prediction-jobs`（全局 in-flight），并以 `/api/v1/async-jobs` 游标轮询作为用户可见任务真值（统一通知抽屉 / `/ai-pre/jobs`）。Web 仅用派发回执展示已受理，不缓存模型驻留推断。
- **托管与引用混合输入（`ReferencePredictionJob`）**：服务端冻结原请求凭据、Task 集合、执行快照与 canonical 原件事实；托管成员统一解析 `TaskOriginal` / 直接 `Item` / primary 关联并按保存位置完整核验（不退回当前桶 URL）。每题整图与全部 ROI 共用同一严格快照。`PredictionInputLease` 独立于业务删除，目标桶须开启版本控制，条件 PUT 后完整核对内容、非 null 不可变 `VersionId` 与 lease 标记再签名投递；失败重试刷新权限与 Task 版本而不重采来源，离线恢复仅重映射位置。

## 模型目录与执行快照

- **只读目录**：`model_catalog` 聚合协议词表、内置声明与项目自训版本（私有训练版本不进全局 `/ml-capabilities/instances`），输出规格、类别来源与操作可用原因。
- **不可变执行快照**：`prediction_execution_snapshots` 保存规范阶段配置、摘要与 schema 版本，由 `async_jobs.execution_snapshot_id` 与 `failed_predictions.execution_snapshot_id` 共同引用；后台仅清理无任何作业或失败项（含已放弃但可恢复失败）引用的过期快照。
- **受控模型冻结**：检测别名 `project-release`、分割别名 `project-release:segment` 仅在新提交时解析并冻结精确版本、部署、registry、权重/类别/项目摘要、发布代次、`framework_version` 与实际试用后的 `inference_runtime`（旧引用不因容器升级静默更换运行时）。普通模型可作源阶段，受控检测模型可作下游裁剪阶段；初跑与失败重试共用 `_run_task_pipeline`，重试固定原完整阶段树与冻结引用，不重解析当前发布。
- **受控实例分割与原生 Mask 规则**：
  - 受控实例分割仅作为图片整图源阶段运行（拒绝裁剪分割、交互与视频组合）；后端返回原尺寸逐实例 RLE，管线完整核验 portable 对象后再取紧外接框供属性 crop 或 bbox prompt，保持原洞、分离部分、实例索引与 SHA 不变。
  - 下游不支持原生掩码回映时以 `NativeMaskChildOutputUnsupported` 显式记阶段失败，禁止静默降级。
  - **引用图片后台原生结果资格（`reference_native_predictions`）**：先整组校验再执行首个 PUT；最终由 Learning 按版本→部署→发布持 `FOR SHARE NOWAIT`，再由 Inference 锁服务池/启用/成员/Registry；`PredictionMeta.extra.reference_native` 记录冻结生成证明，采纳时复核权限、严格原图与 RLE gate，不依赖已过期 AsyncJob。

详见 [ADR-0207 模型目录与冻结管线](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0207-model-catalog-and-frozen-pipelines.md)。

## `predictions` 表与最终写入所有权

| 用途 | 查询位置 |
| :--- | :--- |
| 列出当前可采纳候选框 | `predictions`（按 task 过滤） |
| 查询 AI 运行历史/成功失败/触发人 | `async_jobs`（`batch_predict` / `prediction_retry`） |
| 重置批次后回看历史 | 仅 `async_jobs`（`predictions` 已清空） |
| 工作台渲染紫框 | `predictions` 经 `to_internal_shape` adapter（见[API Schema 边界](./api-schema-boundary)） |

- **最终写入围栏**：`labeling_write_scope` 冻结主体、操作、范围、Task 版本/状态/分派/批次/来源代次（换源一律以 `prediction_source_changed` 拒绝）。`PredictionService.apply_prediction_result()`（实现 `ApplyPredictionResultPort`）在写入前调用 `labeling_write_guard`：按账号 → 项目 → 成员 → 批次/Task 与编辑 advisory 锁重读权威并核对 Job 非终态。
  - 批量要求 `pending` task 与 `active`/未分派 `draft` 批次；工作台使用 `WORKBENCH_AI_EDITABLE_TASK_STATUSES` 且允许本人编辑锁；外部导入保留项目管理准入。
  - 逐帧执行遇短暂锁竞争按指数退避每轮最多重试 `5` 次，持续繁忙由 Celery 段任务按最长 `30s` 退避 `RETRY`（携带原推理结果与 `labeling_write_scope`，不重复推理、不重复计进度，并在延迟前续期兄弟段键）。
  - 二次推理经 `SecondaryInferenceWritePort` 核对源 `Annotation` 版本后直接写属性/子框并推进标注版本。
  - 专用 `create_test_seed_prediction()` 仅允许非生产、显式 E2E 开关且库名带 `_e2e`/`_test` 后缀时无主体写入。
- **工具单位派生（`predictions.tool_unit_id`）**：`derive_tool_unit_from_result` 按 `result[0].type` 映射：`polygonlabels`/`brushlabels`/`multi_polygon` → `region`；`polylinelabels` → `polyline`；`rectanglelabels` → `bbox`（含 `value.rotation` → `rotated_bbox`）；`keypointlabels` → `keypoint`；其余占位 `bbox`（见[标注模块](./annotation-module#工具单位-tool-unit-维度)）。
- **普通批量结果恢复**：冻结成员与作用域后，Jobs 持租约/代次/游标/费用，Labeling 持分块原始结果（`512 KiB` 分块、`2 MiB` 传输上限，不限整题总量）、准备结果与稳定 Prediction ID。完整原始字节落库后，Mask 生成与最终写入可重试（每轮 3 次快速重试，仍忙则延后同一消息；late ack 与 worker 丢失直接从检查点恢复，不重调模型）。
- **失败兜底**：`_BatchPredictTask.on_failure` 仅兜底未绑定持久执行摘要的旧调用；持久批量终态由当前租约持有者写入（详见 [Docker rebuild vs restart](../troubleshooting/docker-rebuild-vs-restart)）。

## 能力协商、模态分流与预标模式

- **能力快照**：`check_health` 探 `/setup` 后调用 `yoao_inference.capabilities.extract_capabilities` 写入 `ml_backend_registry.health_meta["capabilities"]`（`supported_prompts`、`supported_inputs`、`supported_trackers`、`modalities`、`is_interactive`、`warnings`；探测失败 fail-open）。绑定项目时 `PATCH /projects/{id}` 实时校验模态兼容性，不兼容返回 `422`。
- **前端模态分流（`/ai-pre` 与 `/projects/:id/preannotate/*`）**：`image` 走批量/多阶段 `batch_predict`；`video` 可选整段追踪或逐帧检测（`execution_unit="frame"` 在受理时按每段视频冻结 FPS 抽帧采样方案并加速保留帧提取，向模型透传阶段/作业 `prompt`，交互视频追踪独立存于 `VideoTrackerJob.staged_result`，见[视频 AI 追踪架构](./video-ai-tracking)）；`lidar` 不执行批量预标，但开放外部预测导入、就绪批次审阅跳转与按来源清理预测。
- **能力指纹与交互参数 UI 提示隔离**：插件参数 Schema 中的 `x-ui` 交互展示提示不参与服务池能力指纹计算，避免纯界面提示改动造成池成员指纹分裂。
- **GPU 冷启动并发与陈旧账本重置**：GPU 仲裁与冷启动路径已修复冷启动期间的 503 竞争问题；当异常残留陈旧 GPU 账本时，须经已认证的 Inference 所有者执行受签账本重置（已纳入 SDK wire 契约），禁止绕过所有者手清 Redis。
- **托管整段视频固定输入**：按 canonical 来源完整读取、同 FD probe、每 attempt 固定版本临时副本与私有结果资格执行；Mask 内容 GET 独立复核权限与原件，采纳时在 `attributes_meta._video_prediction` 记录受服务端保护的血缘（详见[托管视频的固定输入](/api/guides/predictions#托管视频的固定输入)）。
- **动态参数透传**：`PreannotateRequest.params` 中非 `None` 项覆盖项目级 `box_threshold` / `text_threshold` 兜底值，并按 backend 记忆于 `User.preferences.ai.params_by_backend`。
- **幂等预标模式（`predict_mode`）**：

| 模式 | task 选取 | 旧预测处理 | 用途 |
| :--- | :--- | :--- | :--- |
| `skip_predicted`（默认） | 追加 `total_predictions == 0`（进度分母同步排除） | 保留不动 | 幂等补跑未预标任务 |
| `overwrite` | 不过滤 | 图片推理成功且守卫通过后逐题清理旧 AI 产物（复用 [`clean_task_predictions`](./batch-module#clean-task-predictions)，保留手工标注且不回退 task 状态）并同事务提交新候选 | 改 prompt/阈值后重跑 |
| `append` | 不过滤 | 不清理，直接追加 | 兼容特殊场景 |

> 图片批量与取消 API 共用 `AsyncJob` 行锁（先得锁者胜出）；`execution_unit="frame"` 保留派发前清理合同。

<span id="多阶段预标注pipeline_stages路径-b" aria-hidden="true"></span>

## 多阶段预标注（pipeline_stages，路径 B）

`PreannotateRequest.pipeline_stages` 实现平台层跨 backend 编排（[ADR-0043](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0043-staged-preannotation-pipeline.md)）：源阶段产框 → 下游按 `parent_stage` 与 `parent_class_filter` 投递 → 合并回父框（缺省与单阶段逐字等价）。命名编排 CRUD/apply 由 `yoao_inference.pipeline_manager.PipelineManager` 持有，与执行流水线共用 `validate_saved_pipeline`。裁剪 OCR 子阶段采用 `roi.mode=crop`、`write.target=attributes` 并按父类别名筛选。

### 请求示例与下游投递路由

```jsonc
{
  "ml_backend_id": "<source-backend-uuid>",
  "model_id": "vehicle-detect",
  "pipeline_stages": [
    { "stage": 1, "ml_backend_id": "<source-backend-uuid>", "model_id": "vehicle-detect" },
    {
      "stage": 2,
      "parent_stage": 1,
      "ml_backend_id": "<onnxtools-uuid>",
      "model_id": "vehicle-attr-classify",
      "parent_class_filter": ["car", "truck"],
      "roi": { "pad": 0.05, "mode": "crop" },
      "on_failure": "keep_parent",        // keep_parent（默认）| drop_box
      "on_key_conflict": "reject",        // reject（默认 422）| last_wins
      "write": { "keys": ["vehicle_type", "color"] }
    }
  ]
}
```

API 烘焙 `input.mode`，执行器 `resolve_input_mode` 仅读取已烘焙字段（缺省按 `write.target` 推断）：

| `write.target` × 下游 `supported_inputs` | 投递模式 | 投递内容与典型场景 |
| :--- | :--- | :--- |
| `attributes`（纯分类/OCR） | `crop` | 按 `parent_class_filter` 裁父框 ROI（默认 pad：root+1=5% / +2=8% / +3=12%），回写属性 |
| `geometry` × 含 `geometry` | `geometry` | 全图 URL + 归一化父框 prompts（`tasks[].prompts[]`），如 gsam2 `box-seg` |
| `geometry` × 含 `crop` | `crop` | 裁 ROI 推理后按 crop transform 回映原图坐标 |
| `intermediate` | `geometry` / `crop` | 产出仅供子阶段消费，不落库 |

- **单层并行兄弟**：同 `parent_stage` 可挂多个下游阶段，当前在 worker 内顺序串跑（协议语义为并行）；写同属性键由 `on_key_conflict` 控制（`reject` 在配置期预警、执行期 422；`last_wins` 末位覆盖）。
- **上游几何可裁校验（`check_parent_geometry_roi`）**：上游 `supported_geometric_outputs` 若完全不含 `bbox`/`polygon`/`raster_mask`（如仅 `keypoint`），保存编排返回软提示 `capability_warnings`，触发预标直接 `422` 硬挡（未自报的旧 backend 放行）。
- **trigger 软提示（`warnings: string[]`）**：成功入队时提示能跑但有代价的配置（例如源阶段 `output_mode=both` 同时挂下游会导致框与多边形被重复推理）。
- **ROI 模块（`services/prediction_roi.py`）**：提供 `crop_inputs_from_boxes`、`geometry_prompts_from_boxes`、`collect_geometry_shapes`、`merge_classify_attributes`、`box_class_name`、`remap_geometry_to_image`；不可裁几何（如旋转框/退化框）计入 `skipped_geometry`，原生 RLE 异常显式报错。
- **统计与追溯**：运行中按 5% 步长将 `pipeline_stages` 推送至 `project:{id}:preannotate`（仅传 `job_meta` 时同步推 `global:prediction-jobs`），终态落库 `async_jobs.result.pipeline_stages`；GPU 仲裁拒绝按错误码聚合于 `async_jobs.result.gpu_arbiter_failures` 及 `PredictionMeta.extra.pipeline.gpu_arbiter_failures`，阶段拓扑存于 `PredictionMeta.extra.pipeline`。
- **并发与显存保护**：单实例 `extra_params.max_concurrency` 限进程内并发，`ML_BACKEND_ROUTER_MODE=enforce` 由 Redis lease 收口跨进程上限；`GPU_ARBITER_MODE=observe` 仅记 `would-*` 影子日志，`enforce` 执行 Resident 快路、cold admission 与「优先级 + LRU」空闲驱逐（仅在 drain ACK + 新鲜 health proof + CAS 全成功后释放预算）。

### crop 投递通用化

crop 模式默认通过 **presigned URL** 将 ROI 投递到 import 桶 `prediction-inputs/<attempt UUID>/crops/<框索引>-<SHA>.jpg`（由 `services/prediction_inputs.py` 在 PUT 前独立提交 `prediction_input_leases`，同题重试与并发 job 隔离前缀；支持 `upload_crop` 注入或 `data:` 内联）：

- **配额与超时**：单 attempt 上限 `10,000` 对象、总计 `4 GiB`、单对象 `64 MiB`、最长活动 `2h`；签名最长 `1h` 且不超剩余活动期，`align=False`，`audience="ml"` 选模型可达端点（为空用内部端点，不继承浏览器公网地址）；专用 S3 客户端连接/读超时 `3s/15s`、仅尝试一次。
- **条件清理与恢复**：清理记录无业务级联外键，固定位置、精确清单与 endpoint 摘要；逐对象核对内容、写入标记、ETag 与不可变 `VersionId` 后精确删除版本（存储身份变更、未知版本或同 purpose 未收尾操作均阻止删除；正常删后留 `deleted` 墓碑；过期/不确定保留 `7d` 恢复观察期；旧无位置记录返 `legacy_unpinned`）。Beat 每分钟派 `recover_prediction_inputs` 至 `cleanup`（每轮最多 `50` 条）。应用启动会移除自身创建的导入桶 7 天生命周期规则，避免绕过账本。

### 同步交互、二次推理、批量修复与引用/托管资格矩阵

| 路径 | 编排类 | 输入身份与核心资格边界 |
| :--- | :--- | :--- |
| **引用后台批量 / 工作台** | `ReferencePredictionJob` | API 冻结 Task/Item/Asset/SHA/尺寸/来源修订与 Key proof；worker 用 `worker:<hostname>` 严格快照投递独占 `original/`；逐阶段资格失败整题中止；最终短事务持内容生命周期锁并签发会话绑定 receipt 才允许写入。普通几何采纳由 `prediction_acceptance` 复核当前权限与严格原图。 |
| **引用同步交互 / predict-test** | `ReferenceImageOperation` | 独立请求 UUID（不伪造 AsyncJob）；释放事务后读原图上传临时输入，setup 后、派发前复核；响应边界 try-lock（忙 409）并复核版本与提示标注。交互候选 HMAC receipt 与 logits 绑定 `reference_input`；原生采纳复核原图并签发专用 receipt（15 分钟候选过期后，24h decision 内仍可同请求重放）。 |
| **托管同步交互 / predict-test** | `ManagedImageOperation` | 复用 `prediction_originals` 与 `PredictionInputs` v2，身份为 `original_input`（与 `reference_input` 互斥）；`before_dispatch` 选定实例后复核并释锁发请求；原生采纳重读原件并绑定同 session/顶层事务/可信尺寸/凭据期限的专用 receipt（写入期间凭据过期或 JWT 注销回滚）。 |
| **托管选中框二次推理** | `ManagedSecondaryOperation` | 要求严格 `annotation.write` 与 `annotations:write`；按需编码 ROI 上传（不传整图）；父框按 Labeling 公开锁能力先共享锁核验、落库时独占锁刷新，直接写 `Annotation`/子框与审计（不造 Prediction 或 AsyncJob）。 |
| **引用 / 托管批量 Mask 修复** | `ReferenceRepairUnit` / `ManagedRepairUnit` | 按确定性分片或 SAM 候选组管理冻结原件、源标注与声明模型；SAM 输入用独立 `mask_repair` 租约；最终签发绑定 session/事务/计划/单元/尝试的专属 receipt（`repair_original_receipt`）；采纳核验当前权限与原图，驳回无原件 I/O，确定性修复按已提交检查点支持严格回滚。 |

## 失败预测重试边界

单项与按作业重试由 `application/prediction_retry.py` 受理，通过 `aap-prediction-retries/v1`（准入、读取、成功/失败结算、派发领取/确认）与 `aap-preannotation-results/v1` 协同：

- 同事务固定原失败项、Task 作用域、执行快照、pending `prediction_retry` Job（UUID 作 Celery task ID）与派发 outbox；单项按原设备选队列，按作业走默认路由。
- 模型或 Mask 永久失败仅加一次 `retry_count`（最多 `3` 次）；完整原始输出保存后的重投递、临时输入等待、短写入重试耗尽与提交确认丢失均不增失败次数；账号/来源/dismiss/作业失效则放弃 attempt 不计模型失败。
- 发布确认丢失保留 outbox 由定时 relay 以原 UUID 重投。

## 代码索引

- 模型：`apps/api/app/db/models/async_job.py`、`apps/api/app/db/models/prediction.py`
- 编排与派发：`apps/api/app/application/preannotation_contract.py`、`preannotation_execution.py`、`workers/batch_prediction_dispatch.py`、`workers/tasks.py`、`workers/frame_preannotate.py`
- ROI / 上下文 / 进度：`apps/api/app/services/prediction_roi.py`、`prediction_context.py`、`prediction_progress.py`、`prediction_inputs.py`、`async_job.py`
- 路由与能力：`apps/api/app/api/v1/tasks/predictions.py`、`apps/api/app/api/v1/projects.py`、`apps/inference/src/yoao_inference/capabilities.py`
- 前端：`apps/web/src/pages/AIPreAnnotate/`、`apps/web/src/hooks/useGlobalPreannotationJobs.ts`
- 数据库基线：`apps/api/alembic/versions/0001_baseline.py`
