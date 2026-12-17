---
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-17
---

# ML Backend

全局注册表维护物理推理服务实例（每 URL 全局唯一，项目引用同一 ID 不复制）；ML Backend 必须实现 `GET /health`、`GET /setup` 与 `POST /predict`（规范见[Inference Protocol v2](/plugins/protocols/inference-v2)）。

## 全局注册表与插件安装

```http
GET /api/v1/admin/ml-integrations/all · POST /admin/ml-integrations/probe
POST/PUT/DELETE /api/v1/admin/ml-integrations/registry[/:registry_id] · POST .../health
POST/GET /api/v1/admin/ml-integrations/plugins/installations[/:id]
POST .../plugins/installations/:id/{activate,disable,quiesce,retire,cancel-prepared}
GET/PUT .../plugins/installations/:id/assets
GET /api/v1/plugins/{catalog,catalog-status,instances} · POST /api/v1/plugins/{catalog/sync,inspect-url}
POST /api/v1/plugins/instances/:extension_point/:instance_id/start
GET /api/v1/admin/plugin-deployments/status · POST .../resolve-image · POST .../nodes/:deployment/{check,onboard}
POST/GET/DELETE /api/v1/admin/plugin-deployments/jobs[/:job_id] · POST .../jobs/{prune,:job_id/acknowledge}
POST /api/v1/admin/plugin-deployments/runners/{heartbeat,claim,jobs/:job_id/progress}
```

- **注册约束**：`gpu_resource_id` 与 `vram_budget_mb` 成对填写或同为 `null`；URL 在未退役实例内全局唯一（迁移 `bo0555` 将唯一约束改为排除 `retired` 插件的部分唯一索引），拒绝 `localhost` / `127.0.0.1` / `0.0.0.0` / `::1`（返 `422`）；`/probe` 拒内嵌凭据/query/fragment/控制字符。认证方式用 `auth_method`（`none`/`token`/托管）+ `auth_token`。
- **编辑与删除保护**：仅改 `auth_method`/`auth_token` 可直接保存（递增内部认证修订并清空健康缓存）；修改 URL/GPU/驱逐优先级/`extra_params` 对已有运行时 epoch 的 GPU 实例须先完成 retirement（混合修改返 `409 gpu_backend_retirement_required`）。删除与移除成员要求 `ML_BACKEND_ROUTER_MODE=enforce`、`draining` 且新鲜路由账本 `inflight=0`（否则 `409`/`503`；写锁内重验拓扑，冲突返 `409 ml_backend_topology_changed` / `project_busy`）。
- **独立插件安装与受控宿主机部署器**：API 不访问 Docker socket，超管可通过插件市场（经 `scripts/ops/plugin-deployer-runner.py` 本地队列或 `--transport http` 多节点远程执行器，支持 `resolve-image`、`nodes/{deployment}/{check,onboard}`、`build_plugin_image` 及任务删除/清理）或 `yoao plugins` CLI 执行（见[插件安装与管理](/plugins/manage/)、[安装推理插件](/plugins/manage/inference-install#可安装推理插件)与[旧收据迁移](/plugins/manage/legacy-migration#历史清单与本地收据迁移)）。激活/注册受管插件自动启用对应单实例服务池，退役或撤销预留自动清理成员与空池（迁移 `bo0557`）。`project_admin` 可通过 `GET /api/v1/plugins/instances` 查看脱敏运行态并仅对超管已核验实例调用 `POST .../start`。`manifest.models[]` 与 `manifest.pools` 须与实际 `/setup`/健康及资格一致（ORT CUDA 额外核对每个真实 session 的 provider 链，拒整 session CPU 回退）。预训练变体组合在 HTTP 发送前复核审批；`disable` 不等于 `safe_to_stop`，须完成 `quiesce`（绑定容器 ID 证明）后才可停容器或 `retire`；`cancel-prepared` 仅取消无启动/发布引用的预留。

## 项目启用与服务池绑定

```http
GET/PUT /api/v1/projects/:id/ml-backends/available | /:registry_id/enablement
GET/PUT /api/v1/projects/:id/ml-backends/pools/available | /pools/:pool_id/enablement
PATCH   /api/v1/projects/:id   # { "ml_backend_id": ..., "ai_enabled": true }
```

- **权限分层**：读 list/get/setup/capabilities/交互推理需项目可见（且已启用）；写 enablement/health/refresh/warmup/predict-test 需项目 owner 或超管（`warmup` 要求已启用否则 `404`）；`reload`/`unload` **仅限超管**（池内实例 `unload` 另须 `enforce + draining + inflight=0`）。带 `task_id` 端点强校验任务属路径项目（否则 `404`）。
- 逻辑池 ID 与物理 registry ID 不可互换（项目启用/主绑定用 pool ID，pipeline/默认变体沿用 registry ID）。

## 服务池管理与观测

```http
GET/POST /api/v1/admin/ml-integrations/service-pools · GET/PATCH/DELETE .../service-pools/:pool_id
PUT/DELETE .../service-pools/:pool_id/members/:registry_id · POST .../{drain,resume}
GET /api/v1/admin/ml-integrations/{topology,primary-pool-project-counts,runtime-snapshot,inference-readiness}
POST /api/v1/admin/ml-integrations/gpu-arbiter/resources/reset-ledger
```

- 池/成员变更、`runtime-snapshot`、`inference-readiness` 与 `reset-ledger` 仅超管；成员 `PUT` 对已有成员仅改权重保留 `traffic_state`，跨池或能力指纹不符返 `409`；空池才可删。
- `topology` 在服务端为项目管理员裁剪权重、接流与 GPU 标识；`primary-pool-project-counts` 按 Workspace 主池字段聚合（API Key 需 `*`，读失败返 `503` 非 `0`）。
- `GET /inference-readiness` 返回所有活跃推理实例的 5 项中文就绪检查清单（`container_health` 容器与端点连通性、`asset_approval` 权重资产审批、`gpu_admission` 显存自动调度与准入、`service_pool` 服务池路由状态、`storage_inputs` 临时推理存储桶版本控制）及修复动作提示。
- `POST /gpu-arbiter/resources/reset-ledger` 接收 `{ "gpu_resource_id": "..." }`，清理该已配置 GPU 在 Redis 中的旧账本键并触发 `repair_gpu_arbiter_resources` 收敛，同时写入 `gpu_arbiter.ledger_reset` 审计记录（未配置资源返 `404`）。

## 能力目录（capabilities） {#能力目录-capabilities}

```http
GET  /api/v1/projects/:id/ml-backends/:bid/capabilities
POST /api/v1/projects/:id/ml-backends/:bid/capabilities/refresh
GET  /api/v1/projects/:id/ml-backends/:bid/setup
```

### 项目能力快照

复探 `/setup`（30s 缓存）由 `extract_capabilities` 派生 `models[]`/`infra`/`modalities` 及顶层兼容扁平并集（老 v1 合成 `id="default"` 单模型；非阻断 `warnings[]` 报告词表漂移；不可达返 `502`）。

### 协议能力目录端点

`GET /api/v1/ml-capabilities/protocol`（任意登录用户，`Cache-Control: private, max-age=300` + ETag）返回静态受控词表（`version:"v2"`、9 tasks、6 infras、3 modalities、8 geometries、9 prompts），不依赖实例注册。维护见[Capability Registry Codegen](/dev/concepts/api-schema-boundary#capability-registry-codegen)。

### 实例能力清单端点

`GET /api/v1/ml-capabilities/instances` 返回 `state="connected"` 的全局注册项（`source="env"|"manual"`）模型快照，**裁剪** `url`、`gpu_info`/`cache`/`pool` 与 `params` 防泄露内网拓扑。

## 交互式示例候选与同步预测

### 交互式示例候选

`POST /api/v1/projects/:id/ml-backends/:bid/interactive-annotating`（视频当前帧 `interactive-annotating-frame`）。SAM3 `context.type=exemplar` 组合：`box+polygon → rectanglelabels`、`mask+polygon → polygonlabels`、`both+polygon → 交错 rectangle/polygon`、`mask+mask → 原生 mask`、`both+mask → 交错 rectangle/mask`（成对同标签同分，空 Mask 禁留孤立框）。`accept_receipts` 仅签给 Mask 且绑定完整 `result` 原索引（采纳走[原子采纳](./tasks-and-annotations#原生-ai-mask-候选采纳)）。

### 托管图片同步预测与托管视频的预测测试 {#托管视频的预测测试}

- **托管图片**（`predict-test` & `interactive-annotating`）：核验登记原件（TaskOriginal / DatasetItem / primary），以版本固定独占临时副本投递；setup 后与返回前重检原凭据、权限、版本与维护状态（`mask_prompt_source` 需 `annotations:read`）。原生 receipt 与加密 `mask_input_next` 绑 `original_input` 身份。详见[托管图片固定输入](./predictions#托管图片的固定输入)。
- **托管视频预测测试**（`predict-test?task_id=...`）：完整核验并探测视频（≤ 5 GiB、100 万帧、响应 ≤ 64 MiB），不建后台作业，只读项目管理权限；部署要求见[整视频输入](../../ops/deploy/storage-recovery.md#整视频预标输入的部署与恢复)。
- **`predict-test` 可选临时配置请求体与归一化响应**：`POST /api/v1/projects/:id/ml-backends/:bid/predict-test?task_id=...` 支持省略请求体（保持与旧客户端及 CLI 完全兼容），也支持传入可选 JSON 请求体用于前端未保存参数的实时试跑（零数据库标注/预测写入）：
  - 可选请求字段：`model_id`、`task`、`task_type`、`model_variants`、`params`、`prompt`、`prompt_type`、`output_mode`、`class_filter`、`box_threshold`、`text_threshold`、`frame_index`。
  - 单帧视频预览与校验：视频任务传入非负整数 `frame_index` 时抽取单帧上传临时输入执行同步推理（派生帧尚未就绪返 `409 video_frame_preparing`）；向图片任务传 `frame_index` 或向不支持单次试跑的受控模型（`is_controlled(model_id)`）提交配置均显式返回 `422`。
  - 增量响应字段：在保留 `results[].result` 原始输出的同时，补充经 `to_internal_shape` 归一化的 `normalized_items`（可直接供前端叠加框、多边形、关键点与掩码）以及 `wall_time_ms`、`inference_time_ms`、`model_version`、`cache_hit`、`frame_index`。

### 原地引用图片的同步预测

- `predict-test?task_id=...`（项目管理权 + `tasks:read`，可读已完成任务）与 `interactive-annotating`（任务可编辑 + 交互 AI 开启 + `tasks:read` + `annotations:write`；API 节点须持位置读取锚点）完整核验原图后经独占临时对象投递。
- 原生 Mask 回执与 `mask_input_next` 绑原图 Asset/SHA/尺寸（不符返 `mask_session_mismatch`），采纳走[原子采纳](./tasks-and-annotations#原生-ai-mask-候选采纳)。

审计写入 `ml_registry.*`、`ml_service_pool.*`、`ml_backend.*`。相关：[模型服务注册](../../user-guide/superadmin/ml-backend-registry) · [容器网络](../../dev/troubleshooting/container-networking) · [预标注流水线](../../dev/concepts/prediction-pipeline)
