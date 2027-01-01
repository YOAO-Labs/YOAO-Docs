---
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-31
---

# ML Backend

全局注册表维护物理推理服务实例（每 URL 全局唯一，项目引用同一 ID 不复制）；ML Backend 必须实现 `GET /health`、`GET /setup` 与 `POST /predict`（规范见[Inference Protocol v2](/plugins/protocols/inference-v2)）。

## 全局注册表与插件安装

```http
GET /api/v1/admin/ml-integrations/all · POST /admin/ml-integrations/probe
POST /api/v1/admin/ml-integrations/connect/inspect · POST .../connect
POST /api/v1/admin/ml-integrations/registry/:registry_id/disconnect
PUT/DELETE /api/v1/admin/ml-integrations/registry/:registry_id · POST .../health · POST .../unload
POST/GET /api/v1/admin/ml-integrations/plugins/installations[/:id] · POST .../plugins/direct
PUT .../plugins/installations/:id/credentials · PUT .../plugins/installations/:id/scheduling
POST .../plugins/installations/:id/{probe,activate,disable,desired-state,quiesce,retire,cancel-prepared,remove}
GET .../plugins/remove-jobs[/:job_id] · POST .../plugins/remove-jobs/:job_id/recheck
GET/PUT .../plugins/installations/:id/assets
GET /api/v1/plugins/{catalog,catalog-status,custom-catalog,instances,manageable-projects} · GET /api/v1/plugins/icons/:sha256.:ext
POST /api/v1/plugins/{catalog/sync,inspect-url} · POST /api/v1/admin/plugins/{icons,custom-catalog} · DELETE /api/v1/admin/plugins/custom-catalog/:catalog_id
POST /api/v1/plugins/instances/:extension_point/:instance_id/start
GET /api/v1/admin/plugin-deployments/status · POST .../resolve-image · POST .../resolve-target · POST .../inspect-source · POST .../nodes/:deployment/{check,onboard}
GET /api/v1/admin/plugin-deployments/nodes · POST .../nodes/pair · POST .../nodes/:node_id/revoke
GET /api/v1/admin/plugin-deployments/installations/:installation_id/legacy-takeover-preflight · POST .../legacy-host-reboot-takeover
POST /api/v1/admin/remote-nodes/fingerprint · GET /api/v1/admin/remote-nodes[/:node_id]
POST /api/v1/admin/remote-nodes/pair · POST /api/v1/admin/remote-nodes/:node_id/{confirm-pair,re-pair,unpair,mark-cleaned} · GET .../:node_id/cleanup-command
GET/POST /api/v1/admin/plugin-deployments/jobs · GET/DELETE .../jobs/:job_id · POST .../jobs/{prune,:job_id/acknowledge,:job_id/enable-projects}
POST /api/v1/admin/plugin-deployments/runners/{heartbeat,claim,jobs/:job_id/progress,channel-state,paired-node-credentials,paired-node-fingerprint-mismatch}
GET /api/v1/admin/inference-data-channels[/:registry_id] · POST .../inference-data-channels/:registry_id/{probe,batch-route,batch-grant} · GET .../inputs/:grant_token
GET /api/v1/admin/training/nodes/:node_id/data-channel
POST /api/v1/admin/plugin-bundles/manual-plan · POST /api/v1/admin/plugin-bundles/exports
GET/DELETE /api/v1/admin/plugin-bundles/exports/:export_id · POST .../cancel · GET .../download
GET /api/v1/admin/plugin-deployments/updates/status · POST .../updates/{check,scheduled}
GET /api/v1/admin/plugin-deployments/updates/:installation_id/bindings · PUT .../:installation_id/policy · POST .../:installation_id/apply
```

- **地址直连、原地更新凭据与安全档位（`default` / `strict`）**：所有推理服务统一走单一 `direct_plugin` 接入路径（旧手工 `POST /admin/ml-integrations/registry` 与 `POST /projects/:id/ml-backends` 已移除）。`POST /connect/inspect` 与 `POST /connect` 支持仅填 `IP:端口` 自动探测 `/health` 与 `/setup` 能力，按结构化认证结果按需携带服务 Bearer 令牌完成登记与项目服务池绑定（已登记未绑定支持中断续办与部分项目启用失败后的局部重试，试跑直达 `/projects/:id/preannotate`）；插件自身返回 `401/403` 时返回可识别的服务认证错误并**保留平台登录会话**、不降级为匿名调用。外部直连实例（`execution_mode=direct`）支持经 `PUT /api/v1/admin/ml-integrations/plugins/installations/:id/credentials` 原地更新访问令牌（提交前实时探活校验，探测失败返回 `422` 且不覆盖已保存凭据，`strict` 档位禁止清空凭据）。`POST /registry/:id/disconnect` 或统一异步移除接口解除平台连接且不停止外部进程。默认安全档位 `PLUGIN_SECURITY_PROFILE=default` 放行回环与 RFC1918 私网并支持可选 Bearer 令牌，硬阻断公网明文 HTTP、元数据、链路本地与重定向；设为 `PLUGIN_SECURITY_PROFILE=strict` 时要求内网目标命中 `TRUSTED_INTERNAL_NETWORKS` 且强制携带 Bearer 令牌。预检与实际请求均校验解析结果并固定连接目标，阻断危险 IPv6 映射与重定向绕过。
- **部署任务与项目启用**：超级管理员用 `GET /api/v1/admin/plugin-deployments/jobs` 查询全部保留记录（可按 `deployment`、`status`、`requires_inspection`、`catalog_id` 筛选；`limit` 1–200 默认 50，纯游标分页；`/status` 附带的近期任务不能代替全量列表）。`GET /api/v1/admin/plugin-deployments/jobs/:job_id` 亦允许 `project_admin` 查看**本人发起**的 `start_inference_container` 脱敏进度（其他任务返 `403`）。部署任务成功后，管理员可调 `POST /api/v1/admin/plugin-deployments/jobs/:job_id/enable-projects` 严格为该作业冻结的 `target_project_ids` 启用已安装服务（作业未成功返 `409`）。
- **期望运行态、遗留宿主机重启接管与自定义目录**：超级管理员可通过 `POST /api/v1/admin/ml-integrations/plugins/installations/:id/desired-state`（带 `expected_revision` 及可选 `expected_intent_revision`）更新受管实例的期望运行态（`running`/`stopped`）；对于缺少 `host_boot_id` 的历史离线 GPU 容器实例，可先调 `GET /api/v1/admin/plugin-deployments/installations/:id/legacy-takeover-preflight` 预检，再在开启接管开关时由超管经 `POST .../legacy-host-reboot-takeover` 发起一次性受审计接管。共享第三方插件目录与图标清洗由 `POST /api/v1/admin/plugins/custom-catalog`、`DELETE .../custom-catalog/:catalog_id` 与 `POST /api/v1/admin/plugins/icons` 管理。
- **手动配对恢复**：`GET /api/v1/admin/remote-nodes/:node_id` 仅在 `pending_pair` 状态返回原 `pairing_command`。恢复命令不会换钥，仍须调用 `confirm-pair` 验证。
- **自动目标解析与单次确认异步移除**：`POST /api/v1/admin/plugin-deployments/resolve-target` 根据在线部署节点返回 `single_target_auto`、`selected_deployment` 与避开已占用端口的 `suggested_host_port`（单节点在线时自动选中，多节点时要求选择）。`POST /api/v1/admin/ml-integrations/plugins/installations/:id/remove` 返回 `202` 启动异步移除作业（受管 `container`/`uv_venv` 为 `removal_kind="uninstall"`，外部直连为 `removal_kind="disconnect"`）：立即停止新请求派发，重复提交幂等复用活动作业（`deduplicated: true`），外部直连不断开宿主进程；可通过 `GET /api/v1/admin/ml-integrations/plugins/remove-jobs[/:job_id]` 查询 `queued | draining | removing | succeeded | failed | uncertain` 状态，若超时或清理结果待确认（`uncertain`），通过 `POST .../remove-jobs/:job_id/recheck` 复核并推进清理。
- **可管理兼容项目列表**：`GET /api/v1/plugins/manageable-projects`（`super_admin` 与 `project_admin` 可调用，可选 `registry_id` / `pool_id` / `plugin_id`）返回 `{ edition: "team" | "personal", items: [...] }`，包含各可管理项目的数据模态兼容性（`compatible` / `incompatible_reason`）、`already_enabled` 与 `explicitly_disabled` 状态，供连接或安装后勾选启用项目。
- **注册约束**：`gpu_resource_id` 与 `vram_budget_mb` 成对填写或同为 `null`；URL 在未退役实例内全局唯一（已退役插件记录不占唯一约束），`/probe` 拒内嵌凭据/query/fragment/控制字符。认证方式统一为 `auth_method`（`none` / `token`）+ `auth_token`；暂停/停用态下可通过 `PUT /installations/:id/scheduling` 调整调度配额配置。
- **编辑与删除保护**：仅改 `auth_method`/`auth_token` 可直接保存（递增内部认证修订并清空健康缓存）；修改 URL/GPU/驱逐优先级/`extra_params` 对已有运行时 epoch 的 GPU 实例须先完成 retirement（混合修改返 `409 gpu_backend_retirement_required`）。删除与移除成员要求 `ML_BACKEND_ROUTER_MODE=enforce`、`draining` 且新鲜路由账本 `inflight=0`（否则 `409`/`503`；写锁内重验拓扑，冲突返 `409 ml_backend_topology_changed` / `project_busy`）。
- **本机 / 已配对远端节点 / `uv_venv` 部署、离线交付与样本门禁更新**：API 永不挂载 Docker Socket；`YOAO_MASTER_KEY` 仅挂载给 `api`，部署器通过 `YOAO_DEPLOYER_CAP_FILE` 读取自身的 `deployer/deployer-runner.cap`，普通 Worker 不能领取部署任务。除容器外支持无 Docker 的受管 `uv_venv` 模式，持久化类型化 OS 进程身份（`pid`/`pgid`/`start_ticks`/`host_boot_id`/`launch_generation`/`lockfile_sha256`），依赖锁不变时跳过重建并拒绝旧代回执。远端 SSH 主机经 `/api/v1/admin/remote-nodes/*` **只配对一次**：确认主机指纹后安装节点专属受限 Ed25519 公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`），私钥由 `YOAO_MASTER_KEY` 经 HKDF-SHA256 派生的 `node_ssh_key_wrap` 子密钥加密存储；日常部署（缓存命中或远端直拉零字节推送，否则流式 `docker save | docker load`）、日志查看、重启、权重准备、更新与卸载统一复用 `remote_node_id`，无需重复输入 SSH 密码或私钥。无 SSH 目标可通过 `POST /api/v1/admin/plugin-bundles/manual-plan` 与 `/api/v1/admin/plugin-bundles/exports`（含 `/:export_id`、`/:export_id/cancel`、`/:export_id/download`）由 Runner 流式组装含 `SHA256SUMS` 与启动脚本的容器/`uv_venv` 离线包（不含平台凭据，受限许可权重禁止标为完整包）。更新统一经 `/api/v1/admin/plugin-deployments/updates/{status,check,:installation_id/policy,:installation_id/apply}` 执行（策略：`notify_only` / `auto_compatible_idle` / `follow_dev` / `pinned` / `external_manual`），新制品经独立探活与固定样本真实推理后才单次切流，失败自动回滚并复测，复测失败停流并标记 `rollback_failed_halted`。详见[插件安装与管理](/plugins/manage/)与[安装推理插件](/plugins/manage/inference-install#可安装推理插件)。
- **按实际运行位置自动选择输入路由**：平台按推理实例实际运行位置自动分流，无需手工填写存储地址或维护固定端口通道表单。同机部署（`colocated`）直接使用本地路径；远端部署先从实际模型进程/容器命名空间探测对象存储预签名 URL，直连可达时直接走 `direct_url` 且不打开反向隧道；仅当已配对远端节点直连预签名失败时，才自动通过已配对节点建立随机临时端口（`remote_bind_port=0`）的受限 SSH 反向隧道，并签发绑定项目、作业、对象版本、内容摘要与短有效期的单对象只读输入授权（不转发完整 API、对象存储、数据库或宿主目录，绝不向远端传递 `127.0.0.1`、容器域名或本地路径）。未配对 SSH 的外部直连服务不会被自动接管。

### 官方 uv 插件更新的权限检查

检查更新时，平台按实例的运行方式、操作系统、架构和设备选择目录中的 `target_artifacts` 条目。该条目的 `capabilities` 非空时，使用这份列表**替代**插件顶层的 `capabilities`，不合并两者。字段缺失或为 `null` 时沿用顶层列表。

如果所选目标比已安装实例多出能力，更新检查返回 `can_auto_execute=false`。管理员确认新增能力后才能继续。其他目标单独声明的能力不影响当前实例。

### 实例排空、GPU 核验与权重授权

正常排空只需向 `quiesce` 提交 `expected_revision`。本机 CPU 模式的独立 uv 进程异常退出时，只有所属部署节点能附带 `process_exit`，包含运行中的 `job_id`、`runner_id`、机器的 `host_boot_id` 和完整的 `launch` 进程收据。平台核对作业目标和代次，仍检查追踪任务和服务池排空。管理员不能代报进程退出。

CUDA 独立 uv 进程激活时，平台读取已认证的 `/setup` 中的 `uv_gpu_qualification`，并与健康检查、启动收据对照。报告须匹配安装、注册、PID、启动标识、设备、驱动和依赖及权重清单摘要。`cycles` 的两组值分别为分配前、分配后、卸载后的显存字节数。容器资格报告不能代替该检查。

Linux 沙箱内外的 PID 可能不同。部署器核验宿主机进程与沙箱内 Python 进程的父子关系后，在激活请求中用 `sandbox_pid` 标识报告中的进程。`process_receipt.pid` 仍指向宿主机上的监督进程，用于停启和恢复。未传 `sandbox_pid` 时，报告中的 PID 必须与收据一致。

声明 `manifest.weight_plan` 的 uv 实例通过部署作业管理权重。先读取实例 `assets`，再向 `POST /api/v1/admin/plugin-deployments/jobs` 提交 `prepare_inference_weights`（`manage_inference`）或 `manage_inference_ssh`（`manage_ssh.operation=prepare_weights`，`runtime_mode=uv_venv`，传入关联的 `remote_node_id` 复用已配对节点密钥）。指定安装 ID 和当前修订号，在对应载荷的 `weights` 中传入 `expected_asset_revision`、`descriptor_sha256`、完整的 `approved` 模型规格列表及 `accepted_licenses`。两份列表均为空表示撤销。只有部署节点能凭运行中的作业 ID 回写核验结果。不要向 `PUT .../assets` 直接提交清单或库存来授权。

### 远端节点一次性配对与自动数据路由

- **一次性配对（`/api/v1/admin/remote-nodes/*`）**：先调用 `POST /api/v1/admin/remote-nodes/fingerprint` 探测目标主机 SSH 指纹，再经 `POST /api/v1/admin/remote-nodes/pair` 确认指纹并选择一次性引导方式（`password`、`private_key` 或返回安装命令的 `manual_command`，后者在目标机执行后调用 `POST /api/v1/admin/remote-nodes/:node_id/confirm-pair` 激活）。平台为每个节点生成独立 Ed25519 密钥对，在远端 `~/.ssh/authorized_keys` 写入受限公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`）并验真登录，私钥以 `YOAO_MASTER_KEY` 派生的 `node_ssh_key_wrap` 密钥加密存储；Runner 仅在领取到匹配活动作业时经 `POST /api/v1/admin/plugin-deployments/runners/paired-node-credentials` 获取对应节点密钥。
- **主机指纹漂移立即熔断**：任意 SSH 部署、管理、探活、隧道或清理动作检测到远端主机指纹变化时，Runner 或服务端立即将节点状态置为 `fingerprint_mismatch`（Runner 上报 `POST /api/v1/admin/plugin-deployments/runners/paired-node-fingerprint-mismatch`）并阻断该节点全部 SSH 操作，直至超管核实主机后通过 `POST /api/v1/admin/remote-nodes/:node_id/re-pair` 重新确认指纹并轮换密钥。
- **即时解除配对与远端清理核验**：调用 `POST /api/v1/admin/remote-nodes/:node_id/unpair` 立即作废平台本地加密私钥、断开关联的推理/训练反向通道与输入授权，并连接远端移除 `authorized_keys` 中对应条目且回读核验；远端在线且清理验证通过后置为 `unpaired`（`remote_cleanup_status=verified`），若远端离线或不可达则置为 `cleanup_pending` 并返回 `cleanup_command`（也可经 `GET /api/v1/admin/remote-nodes/:node_id/cleanup-command` 获取），手工清理完成后调用 `POST /api/v1/admin/remote-nodes/:node_id/mark-cleaned` 标记完成。
- **自动路由与通道观测**：已移除手工 `storage-host`、推理/训练 `authorize` 与 `disconnect` 接口以及固定端口/TTL 配置表单。调用 `POST /api/v1/admin/inference-data-channels/:registry_id/probe` 或查询 `GET /api/v1/admin/inference-data-channels[/:registry_id]`、`GET /api/v1/admin/training/nodes/:node_id/data-channel` 可核对 `reachability.platform_to_model_ok`、`reachability.model_to_input_ok`、`model_to_input_mode`（`colocated` / `direct_url` / `ssh_data_channel` / `blocked`）与 `channel_state`（仅 `connected` 表示自动建立的随机临时端口反向隧道已通过消费端探测）。状态回报只接受持部署器令牌且匹配本次作业、目标、Runner 和代次的请求。

### 上游更新与 SSH 恢复

以 `/api/v1/admin/plugin-deployments` 为前缀。超级管理员可通过 `POST /inspect-source` 预检自建来源：指定 `expected_deployment`、`expected_runner_id`、`device`，以及 `git_source`（`repo`、`ref`、`subdir`）或 `local_source`（`path`）之一。SSH 目标还需传 `remote_node_id`；本地归档需传 `offline_bundle: true`。核对返回的完整提交或本地源码摘要，离线归档还须核对 `offline_bundle_sha256`。提交安装时使用返回的固定来源并确认 `approved_source_snapshot`。预检不授权构建。

执行 `POST /updates/check` 后，向 `POST /updates/{installation_id}/apply` 提交确认项。非官方 uv 更新须将 `last_checked_at` 原样传入 `checked_at` 并确认 `approved_source_snapshot`，不要同时指定其他候选。候选已变化时返回 `409`。`candidate_image` 必须与已检查的镜像摘要一致。检查失败时先查看 `last_check_error`，不要复用上次成功的候选。

迁移尚无已安装源码摘要的 uv 实例时，显式指定 `migrate_legacy: true`、`approved_source_snapshot: true` 和固定的 `candidate_git_source` 或 `candidate_local_source`。执行前后通过 `GET /updates/{installation_id}/bindings` 核对启用和主用项目列表。作业入队不代表已切流。

`manage_inference_ssh` 统一传入 `remote_node_id` 复用已配对节点，仅在 `manage_ssh.operation` 为 `recover` 时接受 `reconcile_job_id`（使用该实例在部署节点 `ssh_targets` 中的 `pending_start_job_id`，核对安装 ID、修订、主机指纹和运行模式）。`logs` 只读；`stop` 和 `uninstall` 不会启用实例，以上操作均不要传 `reconcile_job_id`。

`updates/status` 返回已确认的替换关系。若 `superseded_by_installation_id` 非空，沿该字段找到当前安装，再用当前安装 ID 检查、保存策略或更新。旧记录仅供定位，不能提交更新。若新安装还不可见，先刷新实例列表，不要回退到旧 ID。

`active_job` 表示真实作业，`last_checked_at` 表示最近一次上游检查，`last_result` 表示最近一次执行结果或顺延。调度器发现实例忙碌时不会创建作业。此时 `last_result.status` 为 `deferred_busy`，`job_id` 以 `sched-defer-` 开头，不能用它查询部署队列。读取状态不会重新解析已检查的镜像标签。

## 项目启用与服务池绑定

```http
GET/PUT /api/v1/projects/:id/ml-backends/available | /:registry_id/enablement
GET/PUT /api/v1/projects/:id/ml-backends/pools/available | /pools/:pool_id/enablement
PATCH   /api/v1/projects/:id   # { "ml_backend_id": ..., "ai_enabled": true }
```

- **版本可用性契约（`YOAO_EDITION`）**：默认 `team` 模式下，项目必须显式启用服务池（写入 `project_ml_backend_pool` 关联记录）才可调用推理服务，新项目不自动继承；当 `YOAO_EDITION=personal` 时，已获准且活跃（未停用、未进入移除态）的兼容推理服务对新旧项目按需计算可用性，不再向 `project_ml_backend_pool` 批量插入关联行，但单个项目的显式停用记录（`enabled=false`）仍优先覆盖自动可用性。
- **权限分层**：读 list/get/setup/capabilities/交互推理需项目可见（且已启用或满足 `personal` 模态兼容可用性）；写 enablement/health/refresh/warmup/predict-test 需项目 owner 或超管（`warmup` 要求已启用否则 `404`）；`reload`/`unload` **仅限超管**（池内实例 `unload` 另须 `enforce + draining + inflight=0`）。带 `task_id` 端点强校验任务属路径项目（否则 `404`）。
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

复探 `/setup`（30s 缓存）并复用同一规范化路径派生 `models[]`、`ui_modes[]`、`infra`、`modalities` 及顶层兼容扁平并集（老 v1 合成 `id="default"` 单模型；非阻断 `warnings[]` 报告词表漂移与被排除的 `ui_modes[]` 诊断；不可达返 `502`）。`/setup`、`/capabilities`、`POST /capabilities/refresh` 与健康快照返回一致的受控 `ui_modes[]` 与 `warnings[]`，其中 `/setup` 继续保留上游原始 `params` Schema 及其他合法字段；对于声明 `icon.kind="plugin_svg"` 的已安装插件模式，由平台核对制品所有权与单色 SVG 约束后补充同源 `icon_url`。

`tracker_options[]` 是平台根据单个服务的模型和已注册执行能力生成的视频追踪选项。`/setup`、`/capabilities`、刷新、健康快照和实例目录使用同一结构。每项包含 `model_key`、`model_id`、名称与说明、`seed_modes`、`text_required`、`discovery_only`、`outputs`、有效 `max_window_frames`、变体和修正方式（`correction` 为 `mask`、`bbox` 或 `null`）。列表为空表示没有可用的工作台追踪入口，不能按多个服务的 `supported_trackers` 并集自行补全。插件可提供[追踪展示声明](/plugins/protocols/inference-v2#tracker-ui)，不能指定执行器。

### 协议能力目录端点

`GET /api/v1/ml-capabilities/protocol`（任意登录用户，`Cache-Control: private, max-age=300` + ETag）返回静态受控词表（`version:"v2"`、9 tasks、6 infras、3 modalities、8 geometries、9 prompts），不依赖实例注册。维护见[Capability Registry Codegen](/dev/concepts/api-schema-boundary#capability-registry-codegen)。

### 实例能力清单端点

`GET /api/v1/ml-capabilities/instances` 返回已激活且未断开的推理插件模型快照，**裁剪** `url`、`gpu_info`/`cache`/`pool` 与 `params` 防泄露内网拓扑；`source` 仅记录来源，不作为插件可用性判定依据。

## 工作台面板发现、只读 RPC 与受控提案

```http
GET  /api/v1/projects/:project_id/plugin-ui/panels
POST /api/v1/projects/:project_id/plugins/:installation_id/rpc/:method
POST /api/v1/projects/:project_id/plugins/:installation_id/image-analysis/:method
POST /api/v1/projects/:project_id/plugins/:installation_id/proposals/:method
POST /api/v1/tasks/:task_id/plugin-proposals/commit
```

- **面板发现**：`GET /api/v1/projects/:project_id/plugin-ui/panels` 复用 `MLBackendService` 与项目可用性规则（区分团队版显式启用与个人版按需可用，排除显式停用、停派、卸载中、模态不符及 `direct` 直连服务），仅返回已冻结安装的公开面板、安装修订、适用上下文与获准的只读 `methods` / 写提案 `proposal_methods`，绝不返回服务地址、凭据或内部配置。发现结果不构成调用授权。
- **任务级只读 RPC**：`POST /api/v1/projects/:project_id/plugins/:installation_id/rpc/:method` 请求体携带 `task_id`、可选 `video_segment_id` / `frame_index`、`panel_id`、`installation_revision` 与独立 `input`，请求与响应各限 **256 KiB**。
  - **API 授权与脱敏上下文**：从认证会话解析身份（API Key 需同时具备 `tasks:read` 与 `annotations:read`），校验项目访问、任务归属、`task_access.assert_task_visible`、任务阶段、视频分段/帧边界及安装修订，服务端按任务实际状态派生上下文（不信任客户端自报审核模式），并从有权读取的任务标注构建脱敏上下文信封。
  - **Inference 凭据隔离出站**：API 不解密后端令牌、不接收任意 URL，仅向独立 Inference 提交受控操作；Inference 按精确安装与修订打开已核准端点，沿用网络策略与实例 Bearer 认证固定调用插件 `POST /plugin-rpc/{method}`（禁止路径拼接与重定向，不触发模型加载、GPU 准入或生命周期命令；实例停用/排空拒绝新请求并跟踪在途调用直至实际结束）。
  - **返回前复核与审计**：响应经闭合 `yoao-ui-view/v1` 契约校验（深度 `<= 4`、节点 `<= 200`、递归校验方法引用并拒绝写/提案动作）；返回前重新核验账号、任务可见性、安装状态与修订，在途撤权或停用直接丢弃结果返回 `409` / `403`。典型状态码：不可见任务 `404`、无权限/未授权方法 `403`、过期修订或停用 `409`、非法输入 `422`、超限载荷 `413`、非法上游响应 `502`、超时 `504`。每次调用均记录操作者、项目、任务、安装修订、方法、耗时与结果审计日志，不含凭据或敏感正文。
- **只读图片分析**：图片标注或审核任务中，由用户点击宿主的「分析当前图片」按钮发起，不能用作面板初始方法。安装须显式申请图片分析和热图能力。请求需要 `tasks:read`，传入 `task_id`、`panel_id`、`session_id`、`installation_revision`、`model_id`、`target` 和 `params`。工作台用 `expected_image_version` 传入已校验的图片 SHA-256；持有上次响应的调用方也可提供包含维护修订的完整版本。请求上限 256 KiB，版本不符返回 `409`。
  - 插件后端会接收当前原图。宿主只使用受控媒体输入，按实际后端选择直达存储或受限数据通道，发图和返回结果前核对访问权限、安装、模型与权重审批。后端实现 `POST /plugin-image-analysis/{method}`，使用标准 SDK 的 `register_plugin_rpc_handlers(..., analysis_handlers=...)` 注册，不通过普通视图 RPC 执行。
  - 后端返回 `yoao-image-analysis/v1` 单通道 `heatmap_2d`，最大 512 × 512，完整响应不超过 1.5 MiB。较大矩阵可用 `float32_le_b64`。响应绑定面板会话、任务、图片版本、模型和目标。沙箱只获得状态、统计摘要和临时引用，不获得原图、下载地址或热图数值。省略 `heatmap_display` 保持当前图层，显式传 `null` 清除图层并取消该面板未完成的分析。
- **受控提案请求与 Labeling 原子提交**：
  - `POST /api/v1/projects/:project_id/plugins/:installation_id/proposals/:method` 仅限可编辑标注上下文（`annotate:image` / `annotate:video`），审核上下文直接返回 `403`；校验任务写权限、锁、分段/帧边界与项目交互开关，将宿主生成的不可复用 `request_id` 与 `source_revision` 透传给插件，返回经契约和项目标签 Schema 校验的 `ProposalBundleV1` 及平台 HMAC-SHA256 签名的 `proposal_token`，**本身不写标注库**。
  - 选择标注时同时提交 `selected_annotation_id` 和 `selected_annotation_version`。服务端按项目 `tool_bindings` 校验类别、工具和可写字段；视频须传当前帧，且不能超出有效分段。只有宿主能提交原生候选凭据 `native_mask_receipt`；插件仅获得绑定到本次请求的 `selection.native_mask` 引用，不得提交像素。
  - `POST /api/v1/tasks/:task_id/plugin-proposals/commit` 在用户确认后执行 Labeling 写事务，重新核验签名来源、账号、可见性、可编辑性、任务锁、安装激活状态与修订：
    - `patch_selected_attributes` 必须携带发起时原始版本的 `If-Match` 头。标注、审计和回执同事务提交；提交结果未知时，保持原 `idempotency_key`、版本头和请求体重试。撤销和重做使用上一次成功返回的版本；并发冲突返回 `409`，不覆盖当前编辑。
    - `propose_candidates` 使用一个 `idempotency_key` 原子创建全部选中候选、预测溯源和一条采纳历史。选中原生 Mask 引用时，宿主还需在 `native_mask` 中提供原生创建请求，服务端复验签名、内容、任务和帧。任一候选失败整体回滚；同键同内容重放不重复写。撤销和重做走 `/tasks/:task_id/acceptance-history/:acceptance_key/restore`，不依赖插件继续运行。
  - 提案请求与提交分别写入 `plugin_ui.proposal_request` 与 `plugin_ui.proposal_commit` 审计日志，不记录凭据或签名正文。
- **更新审批差异与候选合成 UI 试运行**：`updates/status` 与 `updates/check` 返回 `ui_approval_diff` 并在插件市场更新区列出新增/移除/变更的面板、上下文、只读与写提案方法及输入范围扩大项；权限扩大或无法证明兼容时暂停自动更新等待重新核准。候选实例执行固定样本试跑时同步经 Inference 运行隔离的合成只读 UI 试运行，未通过时拒绝切流并保留原因。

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
