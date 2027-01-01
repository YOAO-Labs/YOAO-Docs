---
title: Inference Protocol v2
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# Inference Protocol v2（ML Backend 协议契约）

本页定义推理服务对平台提供的 HTTP 端点、能力词表、错误与受管生命周期契约。接入教程见[从零编写兼容 HTTP 后端](./http-from-scratch)，SDK 指南见[快速开发推理插件](../sdk/inference-quickstart)，平台路由与凭据见[模型服务接入、路由与认证](/dev/concepts/ml-backend-routing-and-auth)。

**受控模型兼容条目**：必须同时声明 `framework`、`format` 与 `runtime_device`（`format: null` 表示无独立导出格式标识的原生 checkpoint，非通配符；缺字段或空字符串无效）。安装清单、实测 `/setup` 与模型回执须精确匹配，CPU / CUDA 资格分别核对。

## 任务字段、端点总览与鉴权

- **任务词表**（`packages/python-sdk/contracts/task` / `yoao.contracts.task`）：规范 `task` 为 `detect / segment / classify / pose / obb / ocr / doc_layout / tracker / interactive_seg`。参考 backend 在 `/setup` 声明 `task_contract_revision=1`，预测经 `context.task` 接收任务，`context.type` 仅传提示模式（`text / point / interactive_box / exemplar / mask / scribble`）；未声明修订的旧 backend 由平台在传输层恢复旧视觉 `context.type`。`POST /reload` 用 `modality=image|video`（兼容旧 `task_type`）。
- **鉴权**：使用 SDK 提供的认证，不自行读取令牌或实现第二套鉴权。只有受平台监督、仅监听回环地址的本机插件可省略令牌。容器和远端实例由平台单独注入 `YOAO_PLUGIN_TOKEN_FILE`，显式指定的文件无效时拒绝启动。`/health` 保持公开；启用认证后，访问 `/setup`、`/predict`、控制、路由与模型回流端点都要提供同一实例的 Bearer 令牌。
- **直连进程校验**：连接时平台要求 `/health` 在响应头原样回显本次健康挑战，读取 `residency.boot_id`，再核对 `/setup` 中的身份和能力。发送 `POST /predict` 时，平台用 `X-YOAO-Direct-Boot-ID` 指明已核验的进程。SDK 拒绝重复、与当前进程不符或发送给受管实例的启动标识（409）。此标识不能代替访问凭据。

| 端点 | 方法 | 用途 | 条件 |
| --- | --- | --- | --- |
| `/health` | GET | 健康检查、池快照、计算设备与 GPU 驻留观测 | 必需 |
| `/predict` | POST | 批量或交互式预测 | 必需 |
| `/setup` | GET | 能力、多模型目录、变体、参数 Schema 与受管生命周期声明 | 能力协商 / 受管服务需要 |
| `/warmup` | POST | 显式加载变体到权重池 | 可选（需 `/setup.warmup_endpoint=true`） |
| `/versions` | GET | 列出模型版本 `{"versions": [...]}` | 可选 |

平台忽略 base URL 末尾 `/`。

## 1. `GET /health`

返回 HTTP `200` 表示服务可达（不证明模型 / GPU 可执行）。可选返回统一 `pool`（`PoolStatus`）、`compute` 与 `residency` 顶层对象。

### 1.1 GPU 仲裁实时健康挑战

绑定 `gpu_resource_id` 的 backend 在周期探活与 cold 派发后立即探活时，同时收到随机 64 位小写十六进制 challenge：
- Header：`X-YOAO-GPU-Health-Challenge` + `Cache-Control: no-cache`
- Query：`yoao_gpu_health_challenge`

仅当 header 与 query 各出现一次、值完全一致且格式合法时，backend 在响应 header 精确回显 `X-YOAO-GPU-Health-Challenge` 并返回 `Cache-Control: no-store`（JSON body 回显无效）。旧 backend 因未知 query 返回 400/422 时，平台仅重试一次不带 challenge 的普通 `/health`（永不升级为证明）。命中后平台用数据库 `clock_timestamp()` 记 `probe_started_at` / `observed_at` 写入 `health_meta.gpu_arbiter_probe`（写回前锁注册表与 membership 重核 epoch/state，变更即丢弃）。

### 1.2 `compute` 计算设备观测

```json
{
  "compute": {
    "configured_device": "cuda",
    "effective_device": "cpu",
    "effective_provider": null,
    "cpu_fallback_supported": true
  }
}
```

- Torch backend 报 `effective_device`，ORT backend 报 `effective_provider`（已加载业务 session 的一致 primary provider `get_providers()[0]`）；未加载或各 pool 设备不一致时填 `null`，不得以配置偏好冒充 CUDA。
- `cpu_fallback_supported=false` 表示 GPU-only，GPU 不可用须返结构化 `503`；仅在「配置 GPU + 实际 CPU + 未声明 `false`」时展示回退告警。`compute` 仅作诊断，不证明显存已释放。
- **Legacy `POST /reload` / `/unload`**：无 lifecycle body 的 `/unload` 不构成显存减账证据；Grounded-SAM2 `/reload` 支持 `{sam_variant, dino_variant, modality: "image"|"video"}`。新 backend 优先实现 `/warmup`。

### 1.3 受管 GPU 生命周期（能力协商）

完整实现 active / builder / borrower 保护、全池释放、generation fencing、token replay 防护与全部控制端点的 backend，可在 `/setup` 声明精确九字段 `managed_lifecycle`（缺失或多余字段均 fail-closed 为 `null`）：

```json
{
  "managed_lifecycle": {
    "protocol_version": "1",
    "generation_fencing": true,
    "drain_endpoint": "/drain",
    "drain_cancel_endpoint": "/drain/cancel",
    "unload_endpoint": "/unload",
    "mode_endpoint": "/lifecycle/mode",
    "reset_endpoint": "/lifecycle/reset",
    "generation_header": "X-YOAO-GPU-Generation",
    "token_header": "X-YOAO-GPU-Admission-Token"
  }
}
```

- **同轮观测窗口与资格验收**：challenge `/health` 与 `/setup` 在同一观测窗口内执行并记录规范声明 SHA-256（迟到扫描结果丢弃）。五个第一方 GPU backend（YOLO、Grounded-SAM2、SAM3、ONNXTools、RapidOCR）均已实现全池清理，容器模式**必须在目标镜像与唯一可见物理 GPU 上运行镜像内 `scripts/validate_managed_lifecycle.py`**（含 90% 工作集回收门、`passed=true`、`runtime_ephemera_clean=true`；受控实例分割另须 `controlled_segment` 检查，见[分割验收](/dev/how-to/validate-segmentation-online-learning)）并将 `*_MANAGED_LIFECYCLE_VERIFIED` 置为字面量 `1`（默认 `0` 隐藏能力；镜像 / 权重 / pool cap / GPU / driver / runtime 任一变化即失效）。受管 `uv_venv` CUDA 进程则不接受容器验收报告，改在启动时调用 `yoao_plugin_sdk.inference.runtime.uv_qualification.qualify_uv_gpu` 结合 `YOAO_PLUGIN_LOCKFILE` 实测两轮显存分配与释放，并在 `/setup.uv_gpu_qualification` 返回与当前 `boot_id` 绑定的核验结果。
- **`/health.residency` 结构**：`state`（`unloaded|loading|resident|draining|unloading|unknown`）、`gpu_loaded`（`bool|null`）、`active_requests / builders / borrowers`、`draining / evictable`、`generation` 与 `control_epoch`（`1..9223372036854775807` 无前导零十进制字符串，拒 JSON number）、`pools`（ONNXTools 固定 `pipeline/detector/va`，RapidOCR 暴露聚合 `engines`）、`boot_id`、`lifecycle_gate`、`identity: {audience:"aap-gpu-lifecycle", backend_registry_id, gpu_resource_id}`。
- **准入签名与控制顺序**：受管请求携带独立 `X-YOAO-GPU-Generation` 与 `X-YOAO-GPU-Admission-Token`（EdDSA compact JWS，`typ=aap-gpu+jwt`、`aud=aap-gpu-lifecycle`；平台私钥 `GPU_LIFECYCLE_SIGNING_KEYS_FILE` + `GPU_LIFECYCLE_ACTIVE_SIGNING_KID`，backend 公钥 `GPU_LIFECYCLE_VERIFY_KEYS_JSON`；旧 `X-AAP-GPU-*` / `aap_gpu_health_challenge` / `/v1/aap-routing/*` 已停用）。
  1. `/lifecycle/mode` 建立门控（仅带 token，拒 generation header）；legacy unmanaged 进入 enforce 前须先以更大 `control_epoch` 调 `/lifecycle/reset` 清全池。
  2. 驱逐：更大 `generation` 调 `/drain` → 待 `active_requests/builders/borrowers=0` 后同 `generation/owner/operation` 调带 body `/unload`（成功后保留 tombstone）。放弃驱逐以更新 `generation` 调 `/drain/cancel`。

| 场景 | HTTP / `error_code`（`{"detail":{"error_code":"..."}}`） |
| --- | --- |
| draining 拒新请求 | `503 gpu_backend_draining`（可带 `Retry-After`） |
| active 时 unload / reset | `409 gpu_backend_active` |
| 旧 generation / 非法转换 | `409 gpu_generation_conflict` / `409 gpu_transition_conflict` |
| generation 非法 / 不一致 | `422 gpu_generation_invalid` / `422 gpu_generation_mismatch` |
| token 缺失 / 验签 / 过期 / 重放 | `403 gpu_admission_denied` |
| 全池清理失败 | `500 gpu_unload_failed`（residency 保持 `unknown`） |

## 2. `POST /predict`

### 2.1 批量预测（同步）

请求传 `{"tasks": [{"id": "<task_uuid>", "file_path": "<url_or_path>"}], "context"?: {...}}`；响应返回 `{"results": [{"task": "<task_uuid>", "result": [...], "score"?, "model_version"?, "inference_time_ms"?, "cache_hit"?, "model_load_ms"?, "pool_state"?}]}`。服务端超时由 `ml_predict_timeout`（默认 100s）控制，超时记 `failed_predictions` 不阻断后续 batch。

#### 2.1.1 几何 prompt 批量与多阶段投递判别（v2.2）

上游检测器产框后，下游投递形态由 `(write.target, supported_inputs)` 决定：
- `write.target=attributes` → **crop 模式**：裁父框 ROI 发给下游（模型自报 `output_attribute_types` 却不含 `class` 时派发期 `422`）。
- `write.target ∈ {geometry, intermediate}` + `bbox_prompt` → **geometry 模式**：传全图 URL + `tasks[].prompts: [{"box":[x1,y1,x2,y2], "parent_box_idx":0}]`，下游单次 `set_image` 共享 embedding 并按 `parent_box_idx` 回传原图坐标多边形。
- `write.target ∈ {geometry, intermediate}` + `crop` → **crop-detect 模式**：裁父框喂检测器并将检出几何仿射回映至原图坐标（支持深度 ≤3）；两者均不含则 `422`。`resource_profile.batchable=false` 的模型拒绝进批量流水线（配置期返回非阻断 `capability_warnings[]`，派发期 `422`）。

<span id="22-interactive-predict单图或短交互" aria-hidden="true"></span>

### 2.2 交互式预测

仅 `is_interactive=True` 且 `state="connected"` 的 backend 参与路由。请求为单对象 `{"task": {"id", "file_path"}, "context": {...}}`，响应为单条 `PredictionResult`（**无外层 `results` 数组**）。

- **`context` 核心字段**：
  - `type`：`point`（正 / 负全量 `points` + `labels: [1|0]`）、`interactive_box`（单框 `bbox`；旧 `type=bbox` 返 `422`）、`text`（`text` + `output: box|mask|both`，默认 `mask`；`box_threshold`/`text_threshold` 供 Grounded-SAM2，`score_threshold` 供 SAM3）、`exemplar`（`exemplars: [{bbox, label: bool}]` + 可选 `text`，由 `/setup.exemplar_capabilities` 控制 UI）、`mask` / `scribble`（浏览器传源 annotation ID/版本，平台校验后转有界 inline RLE；scribble 限 ≤64 条 / ≤8,192 点 / ≤2,000,000 工作像素，确定性采样 ≤512 点）、`video_tracker`。
  - `model_id`、`output_geometry: "polygon"|"mask"`、`multimask_output`、`simplify_tolerance`（默认 1.0，仅 mask/both 生效）、`model_variants: dict[axis_key, axis_value]`（兼容旧 `variants` / `sam_variant` / `dino_variant` / `model_variant`）。
- **原生 Mask 输出与多轮 `mask_input` 回灌**：
  - `output_geometry="mask"` 时返回 `type="mask"`、`value.rle`（非压缩 COCO column-major RLE：`{encoding:"coco_rle", size:[h,w], counts:[int...]}`，单 RLE ≤4096×4096 / ≤1,000,000 runs / ≤4 MiB，单帧总响应 ≤16 MiB）、可选 `value.preview.points`（≤8,192 点，不参与签名）、`candidate_id` 与平台代理签发的 `accept_receipts`（见[原生 AI Mask 候选采纳](/api/guides/tasks-and-annotations#原生-ai-mask-候选采纳)）。全空前景返回 `result=[]` + `diagnostic={"reason":"empty_mask","retryable":false}`。SAM3 `type=exemplar, output=both, output_geometry=mask` 在平台置 `context.native_mask_companion_boxes=true` 时交错返回 `[rectanglelabels, mask, ...]`。
  - `mask_input_next`：backend 将 `float16(256×256)` → `zlib(6)` → `m1` 前缀 → `base64`（有限值 `[-32,32]`）回传代理，平台封为 5 分钟 Fernet token 返浏览器（`multimask_output=true` 不返回），切换任务 / 帧 / 变体或过期即失效。
- **`type=video_tracker` 与 Context Session**：
  - 支持 `sam2_video`、`sam3_video`（multiplex 文本开集）、`sam3_video_interactive`（PVS 交互追踪），由独立 `VideoPool` 运行（`/health.video_pool` 暴露）。
  - `context.seeds[]` 支持单帧 `{obj_id?, bbox?, points?}` 与多帧纠偏 `{obj_id, prompts:[{frame_index, points?/bbox?/mask_prompt?}]}`（绝对源帧，拒窗外帧）；Mask 纠错帧先 `If-Match` 存手工关键帧再建单窗纠错作业。`output_geometry` 取 `bbox|polygon|mask`（空 mask 置 `outside=true`）；结果项 `{frame_index, geometry, confidence?, outside?, instance_id?, primary?}`。
  - **Context Session**：model 在 `/setup.models[]` 声明 `tracker_context_mode: "session"` 且 `max_context_frames > max_window_frames` 时，平台在同一 span 内按 `tracker_context.action: start → continue → close` 透传不透明 `token`（不落日志 / DB）；状态丢失返 `409 {"reason":"tracker_context_lost"}` 整作业失败重试（禁止静默回退逐窗续种）。支持进程接管恢复的 model 须同时声明非空 `weights_release_id` 与 64 位小写 hex `weights_sha256`。

### 2.3 检测式视频追踪（批量 `/predict`）

与交互式 `video_tracker` 独立：走标准批量 `POST /predict`，`context.task="tracker"`、`supported_inputs=["video"]`、`params.tracker` 选内建关联器（如 `bytetrack`/`botsort`），backend 内部解帧并直接返回聚合后的 `type="video_track_bbox"` 轨迹（`keyframes[].bbox` 归一化 `[0,1]`）。YOLO 单次上限由 `YOLO_TRACKER_MAX_FRAMES`（默认 900）控制。

## 3. `result` 标注 Schema

兼容 Label Studio 风格（坐标兼容 `[0,1]` 与 `[0,100]`）：
- `rectanglelabels`：`x/y/width/height` + 可选 `rotation`（旋转框）+ `rectanglelabels: [class]`
- `polygonlabels` / `polylinelabels`：`points: [[x,y], ...]` + 对应 labels
- `keypointlabels`：`points: [{x, y, v}]`（`v` ∈ `{0,1,2}`）+ `keypointlabels`
- `mask`（原生 Mask）：`value.rle` + `masklabels` + 可选 `preview.points`
- 属性输出（OCR / 分类）：顶层 `attributes`（如 `attributes.text / language / orientation / class`）

## 4. `GET /setup` 与能力声明协议 v2

`/setup` 是能力唯一真相源（架构决策见 [ADR-0020](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0020-ml-backend-capability-negotiation.md)、[ADR-0036](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0036-ml-backend-capability-protocol-v2-multi-model.md)）。

- **直连服务**：使用 `protocol_version: "2.2"`，通过 `plugin_identity` 返回清单里的 `plugin_id` 和 `version`。声明实际运行设备、并发池和非空 `models[]`，不要填入受管实例的 `registry_id` 或 GPU 绑定。缺少身份或模型时无法登记。`infra`、`warmup_endpoint`、`model_metadata_endpoint` 和 `managed_lifecycle` 按实际支持的能力声明。
- **`models[]` 条目关键字段**：`id`、`display_name`、`task`、`model_family`、`infra?`、`is_interactive`、`composition`（`atom` 默认 / `composite`，编排下游选择器仅收 `atom`）、`supported_prompts`、`supported_inputs`、`supported_geometric_outputs`、`output_attribute_types`、`output_attribute_schema`（`select/multiselect` 的 `options` 须为 `[{value,label}]`）、`supported_text_outputs`、`supported_trackers`、`text_driven_trackers`、`supported_variants`（多轴 `{key,title,variants:[{value,label,vram_gb?,tier?,recommended?}]}`）、`variant_combinations`（非笛卡尔积合法组合白名单）、`variants_shared_across_tasks`、`default_variants`（优先级：项目级 > backend > 启动 env）、`default_thresholds`、`resource_profile: {device, batchable}`、`params`（Draft-07 子集；`x-platform-role` 取 `confidence|iou|maxDet|textThreshold|simplifyTolerance|modelVariant`）。
- **交互参数 UI 提示（`x-ui-*`）与服务池指纹隔离**：
  - 仅在所选模型的 `models[].params.properties` 字段描述符上声明；当模型未定义非空参数时才整体回退到顶层 `params`，不合并两套同名字段。
  - `x-ui-scope`：非空提示族字符串数组；工作台交互工具栏消费 `point`、`interactive_box`、`scribble`、`exemplar`（`text` 与 `batch` 保留给各自入口，不在交互工具栏显示；未声明表示适用所有交互提示族）。
  - `x-ui-placement`：`primary`（放交互工具栏快捷主区）或默认 `advanced`（保留在「模型与参数」）。
  - `x-ui-widget`：`slider`（需有限 `minimum` 与 `maximum`）、`segmented`（需非空 `enum`）、`select`（需非空 `enum`）、`switch`（需 `boolean`）；缺失、未知或与字段类型不匹配时回退基础控件，保留原有可编辑性。
  - 这些提示仅控制工作台展示布局，不改变请求合法性、必填约束、`exemplar` 独立阈值会话或按后端的参数偏好存储。服务池能力指纹仅在参数 Schema 注解位置排除 `x-ui-*`（不剥离 `properties` 下的真实参数名、`default`/`const`/`enum`/`examples` 中的数据值或变体键），增删展示提示不导致已有服务池失配。

- **可执行交互预设（`ui_modes[]`）与能力约束**：
  - `/setup` 可选声明 `ui_modes[]`（单后端最多 16 条，严格类型 `InferenceUiModeV1`，禁止额外字段）。数组超限时拒绝整组模式；单条非法或 `id` 重复时仅排除对应条目，并生成结构化 `CapabilityWarning`（`warnings[]`），不阻断普通模型能力。
  - 平台对 `/setup`、`/capabilities`、`POST /capabilities/refresh` 与健康快照复用同一份规范化结果：`/setup` 保留原始 `params` Schema、`labels` 及其他合法字段，返回受控的 `ui_modes`、`tracker_options` 和 `warnings`。
  - **执行条件**：每条模式必须指向同一响应中明确声明的 `models[].id`，满足 `task == "interactive_seg"` 且 `is_interactive == true`，并同时具备所声明 `prompt_family`（仅支持 `point`、`interactive_box`、`scribble`、`exemplar`）、对应必需输入（`point` 需 `point_prompt`，`interactive_box` 需 `bbox_prompt`，`scribble` 需 `scribble_prompt`、`mask_prompt` 与原生 `mask` 输出，`exemplar` 遵循现有示例召回能力）与输出几何（`default_output_geometry` 仅支持 `polygon`、`mask`）。`text` 走批量路径，`ocr`、跟踪器（`tracker`）与 3D 模型不进入本次交互预设契约。
  - **默认参数（`default_params`）**：仅接受目标模型有效 `params.properties` 中可编辑且满足类型、枚举与范围约束的值；禁止覆盖模型变体（`model_variant`/`variants`/`model_variants`/`sam_variant`/`dino_variant`）、模型身份、提示类型、输入来源、输出几何、会话凭据或 `exemplar` 专属阈值（`score_threshold`）。
  - **图标与服务池指纹隔离**：`icon.kind == "host"` 仅接受平台内置 `WorkbenchToolIconId`；`icon.kind == "plugin_svg"` 仅允许已安装（非直连）插件引用平台可核对为当前安装制品所有的已清洗单色 SVG，由平台解析为同源 `icon_url`（不接受上游任意 URL）。`ui_modes[]` 属于请求构造提示，不参与服务池能力指纹计算，增删或调整展示字段不触发服务池失配。

  - **工作台消费语义**：工作台在 `ToolDock` 子菜单与 `InteractiveToolBar` 中按上下文筛选展示有效模式，选择时在当前项目内原子绑定 `backend_id + mode_id + model_id`、提示工具、临时参数覆盖（`default_params` 优先于用户普通偏好，退出后恢复）与有效输出几何；后端停用或不再拥有目标模型时退出预设并提示，不静默回退到首个模型或其他后端。切换预设、调整有效参数、能力失效或切项目会递增会话代次并作废在途请求与旧候选。`plugin_svg` 通过 CSS `mask-image` 与 `currentColor` 渲染并在失败时回退宿主图标；`suggested_hotkey` 仅作建议，不覆盖固定键、用户自定义绑定或冲突按键。

例如，以下 `ui_modes` 条目使用插件提供的框选分割预设：

```json
{
  "id": "sam3-box-polygon",
  "label": "框选分割",
  "description": "拖框生成多边形候选",
  "prompt_family": "interactive_box",
  "model_id": "sam3-interactive-seg",
  "default_params": { "simplify_tolerance": 1.5 },
  "default_output_geometry": "polygon",
  "icon": { "kind": "host", "id": "smart-box" },
  "suggested_hotkey": null
}
```

| `task` | 几何输出（`supported_geometric_outputs`） | result type |
| --- | --- | --- |
| `detect` / `obb` | `bbox` / `rotated_bbox` | `rectanglelabels`（OBB 带 `rotation`） |
| `segment` / `interactive_seg` | `polygon` / `mask` | `polygonlabels` / `mask` |
| `pose` | `keypoint` | `keypointlabels` |
| `classify` | `none` | `attributes.class` |
| `ocr` / `doc_layout` | `bbox`/`rotated_bbox`/`polygon` | 几何 + `attributes.text` / `class_name` |
| `tracker` | per-frame geometry | `video_tracker` 或 `video_track_bbox` |

- **`supported_inputs` 兼容合成**：老 backend 缺此字段时，平台默认给 `full_image`（非交互另加 `crop`），并按 `supported_prompts` 映射 `bbox/point/mask/scribble_prompt`，但**绝不自动猜测 `video`**。
- **可跑参考实现**：[Ultralytics YOLO 插件](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference/ultralytics-yolo)、[RapidOCR 插件](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference/rapidocr)、[`examples/ml-backend/mock-v2-backend/`](https://github.com/YOAO-Labs/YOAO/tree/dev/examples/ml-backend/mock-v2-backend) 与 [Echo 示例](./http-from-scratch#step-1-跑通-echo-示例)。平台派生目录接口见 [ML Backend 平台 API](/api/guides/ml-backend#能力目录-capabilities)。

#### 视频追踪展示 {#tracker-ui}

`/setup` 顶层可按追踪键提供 `tracker_ui`。例如：

```json
{
  "tracker_ui": {
    "sam2_video": {
      "label": "点框追踪",
      "description": "在画布上选择目标。",
      "correction_label": "像素修正",
      "correction_priority": 10
    }
  }
}
```

- `label` 必填，最多 80 字符；`description` 最多 300 字符，`correction_label` 最多 80 字符。均为无首尾空白的可打印文本。`correction_priority` 为 0–100 的整数，默认 0。同类修正中数值越大越优先，不能用外接框覆盖原生 Mask。非法项产生警告，不影响其他有效选项。
- 追踪键、输入输出、点和框、文本要求、变体和窗口仍取自模型能力与平台执行约束。使用 `supported_variants` 中的 `sam_variant` 轴和 `default_variants` 描述可切换档位。没有展示文案时仍可使用已有能力。
- `tracker_ui` 和分割预设都不能注册追踪执行器。组合模式只能由同一服务的文本发现和点框追踪共同提供。平台忽略上游自报的 `tracker_options`，展示文案不参与服务池或追踪执行指纹。

### 4.2 运行时观测、`/health.pool` 与 `POST /warmup`

- **`PredictionResult` 观测**：可选 `cache_hit`（`bool|null`）、`model_load_ms`（不计入 `inference_time_ms`）、`pool_state: {current_size, cap}`。
- **`/health.pool`（`PoolStatus`）**：`{cap, current_size, loaded_keys: [{key, loaded_at, last_used_at, hit_count}], last_evict: {key, at, reason: "lru"|"manual"|"idle_timeout"} | null}`。
- **`POST /warmup`**：仅加载权重不跑完整 forward（不增 `hit_count`），响应 `{ok, model_load_ms, cache_hit, evicted?}`。YOLOE exemplar 预热须传 `task: "interactive_seg"` 命中独立 VP pool。平台代理 `POST /api/v1/projects/{pid}/ml-backends/{bid}/warmup`。

## 5. `GET /versions`（可选）

返回 `{"versions": ["v1.0.0", ...]}`；无版本返空数组，端点不可达不等于空列表。

## 6. 错误响应约定

平台代理保留上游 4xx；`503` 保留并透传 `Retry-After`；其他 5xx / 超时映射 `502`。共享错误类位于 `yoao.contracts.protocol_v2.errors`（`VariantNotSupportedError`、`ModelUnavailableError`）：

| 场景 | HTTP | 响应体 |
| --- | ---: | --- |
| variant 缺失 / 类型错 | 422 | FastAPI/Pydantic validation error |
| variant 值或组合不受支持 | 422 | `{"detail":{"error_code":"variant_not_supported","axis":"size","value":"x","allowed":[...]}}` |
| 权重缺失 / 显存暂不可服务 | 503 | `{"detail":{"error_code":"model_unavailable","key":"...","reason":"..."}}` + `Retry-After` |
| 输入非法 / 未预期异常 | 422 / 500 | 自定义 detail（500 由交互代理映射 502） |

## 7. token / cost 透传与兼容性

- **LLM 成本字段**：`PredictionResult` 可附 `prompt_tokens / completion_tokens / total_tokens / prompt_cost / completion_cost / total_cost / extra`，持久化至 `prediction_metas`。
- **v2.0 → v2.1 兼容归一化**：旧 `context.variants` / `sam_variant` / `dino_variant` / `model_variant` 归一化至 `context.model_variants`（新字段优先）；旧 `params.*_variant.enum` 回落渲染。接入 checklist 见[从零编写兼容 HTTP 后端](./http-from-scratch#integration-checklist)。

### 协议验证

在主仓根运行 `bash scripts/ci/run-ml-cpu-tests.sh run shared-protocol-v2`（受控资产跑 `controlled-assets`）；Echo 与 Mock v2 目录运行 `uv run --extra test pytest -q`。CPU 套件不证明真实权重或 GPU 资格。

## 路由与后端执行范围的定向退役

实例路由与显存驱逐见[模型服务接入、路由与认证](/dev/concepts/ml-backend-routing-and-auth#一个推理请求如何到达-backend)。

### 后端执行范围的定向退役

受管后端监听 `POST /v1/yoao-routing/retire-scope`（旧 `/v1/aap-routing/retire-scope` 已停用，须平台与 backend 同代切换），管理 bearer 鉴权，请求上限 8192 字节，schema `aap-backend-scope-retirement/v1`（精确含退役 ID、registry ID、scope ID、authority epoch、backend incarnation、64 位小写 hex `challenge`、`fence_until`）。后端先屏蔽该 scope 新准入及延迟 token，再返回 `aap-backend-scope-retirement-reply/v1`（`draining` + 正活动数，或 `retired` + `0`），并等待 handler 登记的所有异步 future 真正退出。详见 [ADR-0156](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0156-scoped-inference-retirement.md)。

<span id="12-受控模型热加载协议" aria-hidden="true"></span>

## 12. 受控自训模型部署协议 (/managed-models)

覆盖平台训练产物的受控回流：Ultralytics 原生图片检测、受控 `yolo11n-seg` 实例分割，以及合格 LibreYOLO YOLO9 `t/s/m/c` 原生检测（独立插件）。认证统一使用 `Authorization: Bearer <token>`，匹配插件启动时通过 `YOAO_PLUGIN_TOKEN_FILE` 加载的单一令牌（缺失或不匹配返回 `403`）。模型身份由 `(model_version_id, sha256, classes_digest)` 固定。

### 内置模型类别观测：`GET /models/metadata`

`/setup` 声明 `model_metadata_endpoint=true` 时，健康采集读取 `{schema_version: 1, models: [...]}` 存入 `health_meta.model_metadata`（仅读加载时生成的 sidecar，不触发 GPU 加载）。已核验内置阶段经 `context.builtin_model_ref` 校验 `artifact_sha256 / classes_digest / loader_version`（不符 `409`）。

### 安装与查询：`POST /managed-models` · `GET /managed-models/{version_id}`

| 字段 | 约束 |
| --- | --- |
| `model_version_id` / `sha256` / `classes_digest` | UUID 与 64 位小写 hex 摘要 |
| `classes` | 1–1,000 有序原生类别名 |
| `framework` / `framework_version` / `task` | `ultralytics` 或 `libreyolo`；收据 `task` 用历史 `detection`/`segmentation`，预测用 `detect`/`segment` |
| `size_bytes` / `download_url` | 上限 2 GiB，平台签发短期 URL |
| 框架资格字段 | LibreYOLO 含 `model_family/model_size/artifact_format/artifact_size_bytes/runtime_qualification`（`libreyolo==1.6.0`、CUDA `13.2` FP32，关 half/AMP/TF32）；Ultralytics 分割另含 `output_contract=aap-instance-rle-1` |

Backend 按版本加进程锁下载至临时目录、校验大小 / SHA / CPU 原生结构与类别后原子写入 `CHECKPOINTS_DIR/managed/{model_version_id}/{weights.pt,receipt.json}`。身份一致幂等返回，不同身份 `409`，校验失败 `422`。响应附独立 `inference_runtime`（不回写磁盘训练收据）。`GET /managed-models/{version_id}` 重核权重 SHA（缺失 / 损坏 `409`）。

### 受控分割运行时与像素输出

已登记原生分割运行时固定 `ultralytics` `8.4.177`（r1）/ `8.4.183`（r2）、`torch==2.14.1+cu132`、`torchvision==0.29.1+cu132`、`retina_masks=true`、`mask_processing=ultralytics.utils.ops.process_mask_native`、`mask_threshold=0.0`、`decoder=aap-coco-rle-column-major-1` 及对应源码 SHA-256。推理直接从 `masks.data` 编码原图尺寸 COCO column-major RLE（单引用 ≤4 MiB / ≤1,000,000 runs，`meta` ≤16 MiB，预检 `H×W×max_det ≤ 128,000,000`），`meta` 携带 `trained_model`、`mask_objects` 与 `segmentation`。

### 固定样本试用与发布

安装后平台取原冻结数据验证图经 `POST /predict`（`context.model_id="trained:{id}"` + `context.frozen_model_ref`）试用；Backend 须在 `meta` 回传 `trained_model`、`inference_runtime` 与 `native_class_index`。试用通过仅置部署为 `ready`，由负责人确认后单独创建 `ModelRelease`（按 `(project_id, task)` 隔离：`project-release` 为检测，`project-release:segment` 为分割）。跨版本组合仅白名单放行 Ultralytics `8.4.177 → 8.4.183` 的 YOLO11 检测与 YOLO11n 分割，运行时变化须重新试用。

### 逐样本评估与请求恢复

复用 `POST /predict` 受控身份及 6 个辅助端点（无框架命名 `/sample-evaluations` 路由）：
- 检测：`GET /managed-evaluation/profile`、`GET /managed-evaluation/requests/{request_id}`、`POST .../seal`（响应 ≤256 KiB）。
- 分割：`GET /managed-evaluation/segment/profile`（`implementation="aap-ultralytics-instance-mask"`）、`GET /managed-evaluation/segment/requests/{request_id}`、`POST .../seal`（收据 / seal 响应 ≤17 MiB）。
- 分割评估器 `aap-instance-mask-greedy`（旧 polygon 用 `aap-pixel-center-even-odd-1` 像素化）：≤32 图、≤200 真值与 ≤100 预测/图、总真值 ≤2,000、原图 ≤1,280,000 像素（单边 ≤4,096）、单图 RLE ≤2 MiB、匹配 ≤20,000,000 runs、spec ≤4 MiB、报告 ≤8 MiB。详见[冻结逐样本评估](/dev/concepts/training-datasets#_4-1-冻结逐样本评估)。
