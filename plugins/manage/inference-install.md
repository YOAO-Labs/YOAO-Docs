---
title: 安装官方与自定义推理插件
description: 超级管理员通过插件市场多节点部署器或 yoao plugins CLI 准备、构建、资格核验、批准资产、重启、升级与卸载推理插件
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-31
---

<span id="可安装推理插件" aria-hidden="true"></span>

# 安装官方与自定义推理插件

超级管理员可按目标环境选择四种受控接入方式：已有服务只填 `IP:端口` 地址直连、本机一键部署（Docker 容器或无 Docker 的独立 `uv_venv` 环境）、免预装远端 Runner 的一次性配对远端节点安装，以及无 SSH / 离线主机的手动命令与完整离线包。团队版与个人版均统一通过插件市场接入推理服务（API 启动不再通过环境变量自动同步地址），平台 API 永不挂载 Docker Socket，也不会自动发现或接管外部进程。

## 1. 地址直连与统一编辑推理服务

新建连接与既有实例编辑统一归口至插件市场右侧抽屉的「配置」标签及统一连接/编辑弹窗。在插件市场点击「连接已有服务」或从项目设置、工作台缺省态带入来源项目进入，输入服务 `IP:端口` 后服务端自动探测 `/health` 与 `/setup` 能力：

- **先确认服务由谁启动**：如果是平台安装的实例，直接在原实例中启用项目，不要再填一次地址。独立运行的服务从自己的安装包读取插件标识和版本，不需要填写平台注册 ID。连接失败后可以修正配置并重试。
- **按结构化认证结果展开凭据框与会话保护**：仅当服务端探测结果表明对端要求认证或平台处于 `strict` 安全档位时展开 Bearer Token 输入框（不只依据 `/health` 的 `401`）；令牌错误时在当前表单原地纠正并重新探测，**保留当前平台登录会话**，不会触发平台退出或静默降级为匿名请求。
- **直连凭据原地更新与暂停后调参**：已连接的外部直连服务在「编辑实例」弹窗中支持直接验证并更新访问凭据（`PUT /api/v1/admin/ml-integrations/plugins/installations/{installation_id}/credentials`），提交前实时探活，探测失败不覆盖已保存凭据。在弹窗中点击「暂停接流」后，可直接修改最大并发（`max_concurrency`）、GPU 显存预算（`vram_budget_mb`）与驱逐优先级（`eviction_priority`）并保存，保存后手动恢复接流。
- **连接后按版本启用项目与局部重试**：在 `YOAO_EDITION=team`（默认）模式下，弹窗通过 `GET /api/v1/plugins/manageable-projects` 列出当前账号有管理权的兼容项目（从项目或工作台进入时预选来源项目），仅对勾选项目启用且不批量授权全部项目；若服务已保存但部分项目启用失败，点击「仅重试项目启用」即可补齐，无需重复注册，试跑直达 `/projects/:id/preannotate`（单张试跑无业务写入）。在 `YOAO_EDITION=personal` 模式下，兼容且活跃的服务按需自动对新旧项目可用，无需逐个绑定（单项目显式停用仍优先生效）。
- **单次确认异步断开**：对外部直连服务点击「断开」只需确认一次（`POST /api/v1/admin/ml-integrations/plugins/installations/{installation_id}/remove` 返回 `202`），平台立即停止新派发并在后台等待在途任务排空后清理登记，绝不读取宿主日志或停止外部服务进程。
- **服务重启后**：如果提示进程已变化，请先确认该地址仍指向原插件，再停用并重新启用连接。若换了插件或版本，断开原连接后再接入。健康检查过期时先刷新服务状态，无需重新下载权重。

## 2. 通过本机与多节点部署器安装（Docker 与 `uv_venv`）

使用已有部署器时，无需重新输入凭据。首次接入独立主机请先[配对部署器](./)。从插件详情的「配置」发起安装时，平台调用 `POST /api/v1/admin/plugin-deployments/resolve-target` 解析部署目标：

- **目标与端口**：首次配置时，只有一个合格节点就会自动选中并推荐空闲端口。多个节点可用时，请选择目标。原目标离线、失去信任或不再支持所选部署方式时，平台暂停提交，不会改用另一台主机。
- **容器模式（`container`）**：Runner 将标签解析为固定 `@sha256` 摘要，核验启动回执、实际设备、权重与模型能力后开放试跑；失败自动清理未激活容器并释放端口。支持 `resolve-image`、`nodes/{deployment}/{check,onboard}` 与受控 `build_plugin_image`。
- **无 Docker 的独立 `uv_venv` 模式**：部署器将固定提交或已确认的源码复制到实例私有目录，按 `pyproject.toml` 和 `uv.lock` 选择兼容的 Python 解释器，安装所选设备的依赖。重启前复核源码和环境，一致时直接复用。旧代回执不能停止新实例。
- **安装后项目启用清单与失败局部重试**：`team` 模式下可在安装前或安装完成后勾选有管理权的兼容项目（来源项目默认预选），实例就绪后自动完成项目启用并展示真实可用状态；若实例已安装成功但部分项目启用失败，平台保留已安装实例并仅对失败项目提供重试（`POST /api/v1/admin/plugin-deployments/jobs/{job_id}/enable-projects`），不重装容器或环境、不显示虚假成功。`personal` 模式下安装就绪后兼容项目按需自动可用，不批量写绑定表。
- **端口回收与单实例池启用**：部署弹窗避开已占用端口，分开显示 GPU 资格校验和实例启动。部署失败后，只有确认实例已清理，才会释放对应预留。启动或清理结果未知时，请保留部署器状态目录，按原作业核查。激活后自动启用对应单实例服务池，退役时自动移除成员并清理空池。
- **目标选择与权重缓存**：按目标系统、架构和设备匹配运行目标。部署器的 Python 版本不限制 uv 能选用的解释器。下载权重前会检查磁盘空间和 SHA-256。跨版本复用缓存仍需核对许可和授权范围，卸载时保留其他实例仍在使用的权重。
- **就绪检查折叠与权重审批优先**：实例详情中的推理就绪检查默认折叠全部通过项（「查看 N 项通过检查」/「N 项检查全部通过」），仅展开阻塞与警告项，并优先展示「审批权重资产」等直接修复按钮。

## 3. 远端节点一次性配对安装与离线交付包 {#remote-node-pairing}

从配置窗口打开「管理远端节点」，或直接访问 `/remote-nodes`。选择手动命令配对时，在目标机执行命令后点击「已执行，验证连接」。如果中途关闭或刷新页面，在待确认节点详情中可重新复制原命令并继续验证；待清理节点可通过 `GET /api/v1/admin/remote-nodes/{node_id}/cleanup-command` 重新获取清理命令。若主机指纹已变更，请先通过可信渠道核对，不要继续使用旧命令。个人桌面版在远端任务运行期间会提示休眠或退出可能造成的中断风险。

- **远端节点只配对一次（`/api/v1/admin/remote-nodes/*`）**：无常驻 Runner 的远端主机不再要求每次安装、更新、查看日志或拉通隧道都重新输入 SSH 密码或私钥。首次接入时先探测并确认主机指纹（`POST /api/v1/admin/remote-nodes/fingerprint`），再通过一次性密码、私钥或手动命令完成配对（`POST /api/v1/admin/remote-nodes/pair`，手动命令在远端执行后点击确认调用 `POST .../confirm-pair`）。平台自动为该节点生成独立 Ed25519 密钥对，在远端 `~/.ssh/authorized_keys` 写入受限公钥（`restrict,port-forwarding,permitlisten="127.0.0.1:*"`）并验证登录，私钥由 `YOAO_MASTER_KEY` 派生的 `node_ssh_key_wrap` 子密钥加密保存。
- **自动复用、指纹漂移熔断与即时解绑**：
  - 节点配对后，容器/`uv_venv` 部署（容器镜像已存在则复用，否则优先远端直拉，最后才经 SSH 流式执行 `docker save | docker load`，缓存命中或远端直拉时经 SSH 传输的镜像正文为 0 字节）、日志查看、重启、权重准备、更新与卸载均自动复用已配对节点，无需重复提交临时凭据。
  - 若远端主机指纹发生变化，平台立即将该节点标记为 `fingerprint_mismatch` 并阻断所有后续操作，直至超管核实主机后重新配对（`POST /api/v1/admin/remote-nodes/{node_id}/re-pair`）确认新指纹。
  - 执行「解除配对」（`POST /api/v1/admin/remote-nodes/{node_id}/unpair`）后，平台立即作废本地加密私钥、断开该节点关联的推理/训练隧道与输入授权，并尝试登录远端删除 `authorized_keys` 中对应条目并核验结果：远端在线且验证移除后标记为 `unpaired`，远端离线或无法清理时明确标记为 `cleanup_pending` 并提供手工清理命令（清理完成后可点击标记已清理）。
- **按实际运行位置自动选择数据路由**：平台根据模型实际运行位置自动分流输入，不再提供手工存储地址或固定端口/TTL 的数据通道表单：
  - **同机部署（`colocated`）**：直接使用本地路径。
  - **远端直连预签名（`direct_url`）**：在远端模型实际运行的宿主机或容器命名空间内探测对象存储预签名 URL；直连可达时直接走 `direct_url`，绝不打开反向隧道。
  - **自动受限反向隧道回退（`ssh_data_channel`）**：仅当已配对远端节点直连预签名不可达时，平台才自动借由已配对节点打开随机临时端口（`0`）的受限 SSH 反向隧道，并签发绑定项目、作业、对象版本、内容摘要与短有效期的单对象只读授权（不转发完整 API、对象存储、数据库或宿主目录，绝不向远端传递 `127.0.0.1`、容器域名或本地路径）。未配对 SSH 的外部直连服务不会被自动接管。
- **手动命令与 Runner 离线包（`/api/v1/admin/plugin-bundles/*`）**：无 SSH 访问时可复制与离线包共用同一解析结果的在线启动命令，或由有权访问制品的 Runner 按目标架构流式打包容器镜像归档 / `uv_venv` 锁定依赖包与可分发必要权重（附 `SHA256SUMS`、启动脚本与说明，不含平台凭据，启动禁止隐式拉取）。受限许可权重（如 AGPL 未获再分发许可）单独列出合法获取方式与目标机校验步骤，缺件绝不标为完整包。

## 独立 uv 安装与远端数据路由 {#remote-inputs}

在插件市场打开插件的「配置」标签，选择「部署推理服务（uv 或容器）」，将运行方式设为「独立 uv 环境」。uv 隔离依赖，不隔离不可信代码。

本机和 SSH 在线安装默认优先从清华 PyPI 镜像和南京大学 PyTorch 镜像下载公开依赖。镜像不可用或文件校验失败时，部署器自动改用锁定的官方源，仍按 `uv.lock` 校验。无需手动切换源。

- **官方源码快照**：选择部署节点和运行设备。SSH 安装请先配对远端节点并核对指纹。平台按目录记录固定提交、插件子目录和设备，不需要手填下载地址。部署器按项目的 `requires-python` 选择解释器。
- **自建 Git 仓库**：填写部署节点允许访问的 HTTPS 仓库、分支或标签以及插件子目录，由 `POST /api/v1/admin/plugin-deployments/inspect-source` 预检并解析完整提交、插件标识、版本和源码摘要。只授权已审阅的快照，不要把凭据写进仓库地址。
- **目标机受控目录**：填写 `--allowed-build-roots` 范围内的绝对路径。SSH 安装读取远端目录。预检后若目录内容变化，必须重新检查并授权。安装完成后移动原目录不会改变实例私有快照。
- **离线归档**：按目标系统、架构和设备导出源码与锁定依赖，先在目标节点准备匹配的解释器和系统依赖，再选择受控目录内的归档。核对归档和源码摘要后确认安装。缺少依赖时安装失败，不会联网补齐。模型权重仍须单独授权。
- **旧实例迁移**：先盘点旧实例和未结束的作业。不能从版本号或旧包摘要推测源码提交。确认替代快照和中断风险后逐实例迁移，检查候选试跑、项目绑定、许可与恢复结果。未核实前保留旧环境；复制回执不能恢复运行中的服务。

安装完成后，平台在推理模型或训练执行器实际运行位置自动探测对象存储预签名 URL：直连可达时直接走 `direct_url` 且不建隧道；仅在直连失败且目标属于已配对远端节点时，才自动建立随机临时端口（`0`）的受限 SSH 反向隧道并完成消费端探测验证。在「插件市场 → 插件 → 远端推理数据通道」可执行「分开探测路径」核对推理服务与输入回程状态；若受限隧道因 Runner 退出或主机指纹漂移中断，先恢复部署器或重新确认节点指纹后再次探测即可自动恢复，无须手工填写端口、TTL 或临时 SSH 凭据。

训练节点在训练器的「部署与启动」中选择已配对远端节点即可复用节点密钥配置槽位与自动通道；断线恢复须在租约到期前完成。若提示无可用部署节点，请检查[部署器和转发权限](/ops/deploy/ml-backend-maintenance#restricted-channel)。

### 盘点旧实例

在能读取 Runner 状态目录和平台部署队列的主机上，从 YOAO 仓库根目录运行。先将 `RUNNER_STATE`、`OPERATIONS_DIR` 分别设为这两个目录的绝对路径。`BACKUP_ROOT` 必须是两者之外独立的私有目录（权限 `700`）。`PLATFORM_ORIGIN` 填平台 HTTPS 地址，不带 `/api`。`TOKEN_FILE` 指向仅本人可读的超级管理员令牌文件。

```bash
apps/api/.venv/bin/python scripts/ops/migrate_uv_plugin_instances.py inventory \
  --state-root "$RUNNER_STATE" \
  --operations-dir "$OPERATIONS_DIR" \
  --backup-root "$BACKUP_ROOT" \
  --api-url "$PLATFORM_ORIGIN" \
  --api-token-file "$TOKEN_FILE"
```

有多个 Runner 时，重复传入 `--state-root`。`inventory` 只盘点，不会提交迁移作业。

## 按需授权模型权重 {#model-weights}

只有声明了按需权重计划（`weight_plan`）的独立 uv 实例支持此流程。官方 6 个推理插件中，RapidOCR（17 组规格 / 13 文件）、Ultralytics YOLO（4 组规格 / 4 文件）、LibreYOLO（4 组规格 / 4 文件）、Grounded-SAM2（36 组规格 / 11 文件）与 SAM3（5 组规格 / 2 文件）均已提供 `weight_plan`。安装服务时只准备运行环境和锁定依赖，服务启动成功不代表模型已经可用。同步目录不会修改现有实例的权重清单。

1. 在插件市场打开已启动的目标实例详情，核对部署节点，再选择需要的模型和规格。请保留仍需使用的组合，本次提交会替换该实例的授权。
2. 核对文件、预计下载量和许可。多个组合共用的文件只计一次。RapidOCR 的每组规格需要检测、方向分类和识别三个文件。使用时请遵守 Apache-2.0 并保留 PaddleOCR 归属声明。使用 YOLO 前须核实 AGPL-3.0 或适用的商业授权。不能确认使用权时不要提交。
3. 确认许可后提交。已配对的远端节点会复用节点密钥。部署节点先核验缓存中的文件，再下载允许自动获取的缺失文件。**[SAM3](/plugins/official/inference/sam3) 不会自动下载权重**：请先取得许可，将所选规格的权重放入目标实例的 `data/models/` 目录或复用节点上已核验的缓存。缺少文件或摘要不符时，授权不会生效。
4. 等待实例详情显示已授权的组合数、实际下载和缓存复用的文件数，再试跑所选规格。

下载失败不会扩大授权。解决网络或磁盘问题后重新提交，已校验的文件可以复用。若提示实例或授权已变化，请刷新并重新选择。取消全部勾选并撤销授权会阻止平台继续使用这些组合，不会删除缓存。读取授权不等于离线再分发许可。

### 独立 uv 服务的 GPU 检查

选择 CUDA 时，部署节点需要可用的 NVIDIA 驱动、分配给实例的 GPU 和平台签名验证密钥。启动时服务会核对实际设备并测试显存分配和释放，不会下载模型。授权后首次使用每个规格时，服务还会加载并卸载模型两次，因此首次请求较慢。设备不符、未通过签名准入或显存释放不达标时会拒绝请求，不会改用 CPU。

## 4. 单路径样本门禁更新与自动回滚

推理插件的手动检查、定时巡检与空闲自动更新统一走 `/api/v1/admin/plugin-deployments/updates/*` 与 Runner `update_inference_plugin` 同一作业锁与修订链路，详情页分开展示上游可用版本、已安装版本、实际运行版本与上次成功检查时间；点击插件市场顶栏「更新」同步官方目录后，会自动联动检查超级管理员已部署推理实例的上游更新状态，并在卡片、详情抽屉与实例表统一展示「可更新 / 更新中 / 待核查」徽章：

- **容器跟踪引用与自建重建**：容器实例支持配置跟踪镜像引用（自建 / Compose 容器）并触发「重新构建镜像」，兼容官方 `yolo` 到 `ultralytics-yolo` 的平滑别名升级；宿主机部署器在构建和同步依赖时自动探测国内 PyPI / uv 索引源（兼容 `--require-hashes` 校验）。

- **更新策略**：默认 `notify_only`；`auto_compatible_idle` 仅在实例空闲且兼容时自动更新；`follow_dev` 不等于自动执行；`pinned` 不跟随；`external_manual` 仅提示。权限扩大、主版本不兼容、严格档审批以及已解绑或指纹漂移节点（`fingerprint_mismatch`）均不能被定时入口绕过。
- **目标权限与面板授权差异**：官方 uv 插件按当前实例的运行目标检查新增能力。例如，只有 CUDA 目标新增能力时，CUDA 实例需要管理员确认，CPU 实例不会因此暂停自动更新。若候选插件声明了工作台只读面板（`ui`），更新区会逐项展示新增、移除及变更的面板、上下文、RPC 方法与输入范围；新增面板或权限范围扩大时暂停自动更新并要求重新核准，仅修改文案的兼容更新可保持自动流程。
- **按需权重**：更新前至少授权一个模型规格。本机和 SSH 仅在权重清单相同时沿用原实例仍有效的授权。部署节点重新核验所选文件，再用已授权的规格试跑。若清单变化，请另行安装候选版本并确认授权。
- **切流与回滚安全**：先固定原配置与候选制品，同摘要自动跳过不重复传输。双实例模式以独立端口启动候选，单卡模式先提示中断并按 `disable → quiesce → 核实退出` 替换。候选必须通过独立探活、固定样本真实推理以及（声明了 `ui` 时）经 Inference 执行的隔离合成 UI 试运行，才执行单次路由与项目绑定切换（旧任务不换版，旧面板请求无法重放至新安装）。若试跑失败，自动恢复旧制品并复测；若回滚复测仍失败，平台停流并置告警状态 `rollback_failed_halted` 等待人工核查。

## CLI 前置条件与环境隔离

- 非 root 的 Docker 管理员账号；托管容器沿用操作者的 UID/GID，每个安装使用独立的私有状态目录（权限 `0700`）。
- 显式非 `host` 的 Docker 网络与已加载的不可变 OCI 摘要镜像（`@sha256:...`）。
- GPU 插件另需 NVIDIA Container Toolkit、平台已配置的 `gpu_resource_id` 与物理 `physical_gpu_uuid`。
- 使用 Python 3.11+ 直接从 PyPI 或可信离线 wheelhouse 安装 `yoao-sdk[plugins]`；部署 extra 不包含 Torch 或模型权重：

```bash
python -m venv .venv
source .venv/bin/activate
# 在线环境直接从 PyPI 安装：
python -m pip install 'yoao-sdk[plugins]'
# 离线或受控环境从可信 wheelhouse 安装：
# python -m pip install --no-index --find-links /path/to/wheelhouse 'yoao-sdk[plugins]'
export YOAO_BASE_URL="https://platform.example"
export YOAO_API_KEY="<超级管理员 API 密钥>"
```

## 编写 `deployment.json`

以下是完整 `deployment.json` 结构示例（非可直接部署的真实制品）。将摘要、Ed25519 公钥、资源 ID、媒体主机与资产来源替换为经审核的真实值；`manifest` 以插件作者交付并经管理员审核的完整 manifest 为准。

```json
{
  "name": "LibreYOLO detection",
  "url": "http://172.17.0.1:18000",
  "manifest": {
    "manifest_schema": "yoao-extension-manifest/v1",
    "extension_point": "inference",
    "plugin_id": "libreyolo",
    "version": "0.1.0",
    "publisher": "实际发布者",
    "license": "实际制品许可证",
    "protocol_version": "yoao-inference/v2",
    "artifact": "registry.example/libreyolo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "entrypoint": ["my-libreyolo-plugin", "serve", "--host", "0.0.0.0", "--port", "8000"],
    "capabilities": ["inference", "detection", "managed_models"],
    "resource": { "memory_mb": 16384 },
    "extension": {
      "execution_mode": "container",
      "sdk_compatibility": "0.1.0",
      "models": [
        {
          "id": "detect",
          "task": "detect",
          "is_interactive": false,
          "supported_prompts": ["none"],
          "supported_inputs": ["full_image", "crop"],
          "supported_geometric_outputs": ["bbox"]
        }
      ],
      "pools": { "models": { "cap": 1 } },
      "compute": { "device": "cuda", "gpu_memory_mb": 8192 },
      "asset_manifest_sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "managed_model_compatibility": [
        {
          "framework": "libreyolo",
          "format": "libreyolo-native-state-dict-1.0",
          "runtime_device": "cuda"
        }
      ],
      "allowed_asset_sources": ["https://assets.example"]
    }
  },
  "gpu_resource_id": "gpu-worker-1",
  "physical_gpu_uuid": "GPU-12345678-1234-1234-1234-123456789abc",
  "network": "yoao-plugins",
  "host_port": 18000,
  "container_port": 8000,
  "cpus": 4,
  "gpu_verify_keyring": { "key-1": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
  "image_hosts": ["media.example"]
}
```

关键字段约束：

- `gpu_resource_id` 与 `physical_gpu_uuid` 对应平台逐卡资源；安装器仅将该卡挂载为容器内逻辑 `cuda:0`。
- `image_hosts` 为推理图片下载主机名白名单，`allowed_asset_sources` 为受控资产下载源 HTTP(S) origin 白名单。
- `gpu_verify_keyring` 为 `key_id -> unpadded base64url Ed25519 公钥` 映射，安装器将其写入并只读挂载到容器 `data/gpu-keyring.json`；禁止写入签发私钥。
- `models` 与 `pools` 必须与服务端 `/setup` 及健康挑战完全一致；多报或漏报会拒绝激活。
- 若支持加载自训 checkpoint，须声明 `managed_model_compatibility`（Ultralytics 原生权重使用 `"format": null`）。

| 运行配置 | 安装配置与证明 |
| --- | --- |
| CPU | `resource.device` 为 `cpu`，`gpu_memory_mb` 为 `0`；不配置 GPU 资源、UUID 或公钥，不提交 GPU 报告。安装器统一注入 `NVIDIA_VISIBLE_DEVICES=void` 与空的 `CUDA_VISIBLE_DEVICES`。 |
| CUDA | 显式绑定物理卡 UUID、显存预算与验签公钥；提交与镜像、资产、驱动及池拓扑一致的资格报告。 |

## 预留、资格核验与安装激活

```bash
yoao plugins inspect-image --image registry.example/libreyolo@sha256:... --json
yoao plugins prepare --config deployment.json --state-dir ./plugin-state --json
# 仅 LibreYOLO 等声明支持 prepare-assets 命令的镜像提供此步骤
yoao plugins prepare-assets --state-dir ./plugin-state --json
# 管理员审核与该安装身份、镜像和 GPU 绑定的资格报告后安装并激活
yoao plugins install --state-dir ./plugin-state --qualification gpu-report.json --yes --json
yoao plugins status --state-dir ./plugin-state --json
```

也可直接通过 `yoao plugins qualify --state-dir ./plugin-state --asset-dir ./assets --model-approval-ref ...` 或 `yoao plugins install --qualify` 在安装期调用镜像内置的资格检查逻辑。注意开发自测生成的 `yoao-plugin check --qualify-local` 报告不等于平台托管资格报告。

- **RapidOCR CPU 说明**：使用 `Dockerfile.cpu` 镜像，保持默认 `RAPIDOCR_POOL_CAP=3`，将 `container_port` 设为 `8005`，准备权重后直接执行 `yoao plugins install --state-dir ./rapidocr-state --yes --json`（不传 `--qualification`）。
- **重试与故障恢复**：若请求超时或中断，先用原状态目录执行 `yoao plugins status --state-dir ./plugin-state --json`，切勿另造状态目录或直接手删容器。
- `extension.compute` 在 CPU 模式下固定 `"device": "cpu"` 且 `"gpu_memory_mb": 0`；CUDA 模式下显式绑定物理卡 UUID、显存预算与验签公钥。
- **安装 API、凭据更新与异步移除**：底层集合为 `/api/v1/admin/ml-integrations/plugins/installations`，生命周期变更需携带 `expected_revision`（安装 UUID 兼作重试幂等键）；外部直连实例可通过 `PUT .../installations/{installation_id}/credentials` 经实时探活原地更新访问令牌；停用或暂停态下可通过 `PUT .../installations/{installation_id}/scheduling` 更新调度配额配置；统一异步移除入口为 `POST .../installations/{installation_id}/remove`（返回 `202`）、`GET .../remove-jobs` 与 `POST .../remove-jobs/{job_id}/recheck`。

## 预训练资产测量与批准

以下命令用于容器安装。带按需权重清单的独立 uv 实例请在[实例详情中选择模型并确认许可](#model-weights)，不能用 `approve-assets` 跳过目标机校验。

安装激活与项目启用不会自动授权使用预训练权重。超级管理员须审核插件发布的 selection descriptor，创建 `choices.json`（含 `approved` 数组，每项为 `{"model_id": "...", "variants": {...}}`），然后提交测量批准：

```bash
yoao plugins asset-approvals --state-dir ./plugin-state --json
yoao plugins approve-assets --state-dir ./plugin-state --descriptor selections.json \
  --choices choices.json --expected-revision 0 --yes --json
```

`approve-assets` 在运行容器内执行固定 Python 标准库测量程序（要求镜像提供 `python3`，无需平台 SDK，也不初始化 CUDA），逐文件核验挂载目录 SHA-256 与字节大小并拒绝符号链接。文件变更或容器重启后均须重新测量并提交。

若历史 manifest 缺少 `models` 与 `pools` 声明，必须先完成[历史清单与本地收据迁移](./legacy-migration)。

## 停用、重启、升级与异步移除 {#instance-recovery}

- **单次确认异步移除（`uninstall` / `disconnect`）**：在插件市场抽屉「配置」标签中，受管 `container` / `uv_venv` 实例提供「卸载」，外部直连服务提供「断开」，自定义目录项提供「删除」（仅移除目录条目，绝不卸载或停止已在运行的实例）。点击「卸载」或「断开」经一次确认后提交 `POST /api/v1/admin/ml-integrations/plugins/installations/{installation_id}/remove`（返回 `202`），平台立即停止新请求派发并创建可追踪移除作业（重复提交幂等复用原活动作业，不发起第二次卸载）：
  - 后台等待在途执行排空，核对启动身份、训练发布/冻结任务依赖与资源释放后再完成清理；刷新页面仍持续展示「正在移除」与当前阶段（`queued` / `draining` / `removing`）。
  - 外部直连服务的「断开」只停止平台派发并解除登记，不会终止外部进程。
  - 若排空超时或远端清理结果无法确认，作业转入 `uncertain` 状态而非视作完成，界面提供「继续核对」按钮（调用 `POST /api/v1/admin/ml-integrations/plugins/remove-jobs/{job_id}/recheck`）核查最终结果并推进清理。
- 停用阻塞新请求，但 `disabled` 不等于 `safe_to_stop`。存在追踪作用域或未决显存租约时，须先安全排空并等待租约硬期限过期，否则 `disable` 会保留原状态并返回冲突。
- 若本机 CPU 模式的独立 uv 进程异常退出，请保留部署器状态目录，在原节点选择重启、停止或卸载。部署器须确认系统没有重启、原进程和进程组都已消失且端口空闲。平台核对当前作业、启动身份和修订后才允许继续。端点超时本身不能证明进程已退出。此路径不适用于 GPU 或 SSH 实例。
- 远端 SSH 实例启动后失联，先刷新插件市场，核对实例、修订、节点配对状态和主机指纹。若部署器找不到与原作业匹配的收据，重启后仍需核查。按安装 ID 对照[部署器收据和 SSH 目标机运行文件](/ops/deploy/ml-backend-maintenance#artifact-paths)，不要把缺少收据当作实例已停止。
- 「查看日志」不会恢复流量或解除核查。要接收请求，选择「恢复并启用远程实例」。若主机指纹漂移或已解绑，须先重新配对。部署器核对原作业与远端进程，不会另起一个实例。只需清理时，选择停止或卸载。
- 若启动身份不匹配，请保留状态目录并核查目标机。CUDA 设备、驱动或镜像变更后，须重新通过资格核验。若本机容器重启回包丢失，在原节点重启部署器，或使用原状态目录重试 `restart`。
- **本机 GPU 容器跨宿主机重启无人值守恢复与三态治理**：通过独立节点配对（`/api/v1/admin/plugin-deployments/nodes/pair`）托管的本机容器插件会记录持久化期望状态（`desired_state`: `running` / `stopped`、`intent_revision`）与宿主机内核启动标识（`host_boot_id`）。宿主机整机重启后，部署节点自动识别已退出的 `desired_state = "running"` 实例，越过旧 GPU 令牌有效期围栏（`token_expiry_high_water`）提交 `host_reboot` 离线终止证明，原位重建候选容器并按恢复前快照精确还原服务池开关与成员接流状态；宿主机 NVIDIA 驱动版本变化时对同镜像自动重跑 `qualify`。管理员手动停止的实例保持 `desired_state = "stopped"`，重启后不会被自动拉起。单实例退避（5 秒起步、上限 5 分钟、15 分钟最多 5 次）或人工核查阻塞仅锁定该实例及其 GPU/端口，不阻塞同节点其他 GPU 实例及只读日志查看。
- **存量缺少历史 `host_boot_id` 实例的一次性接管**：升级前已存在的离线容器因缺少历史 `host_boot_id`，默认阻塞无人值守自动恢复。在插件市场实例详情页点击「只读预检存量接管」（`GET /api/v1/admin/plugin-deployments/installations/{id}/legacy-takeover-preflight`）确认原容器非运行、启动与退出时间早于当前内核启动时刻、原容器 cgroup 零存活进程且目标端口空闲后，由超级管理员发起一次性受审计接管（`POST /api/v1/admin/plugin-deployments/installations/{id}/legacy-host-reboot-takeover`）并在新代次写入正式 `host_boot_id` 基线。
- 保留同一安装身份并更换运行容器时，使用 `restart`；重启返回 `active` 后，须用原状态目录重新执行 `approve-assets`，并在服务池管理显式 `resume` 成员。

```bash
yoao plugins restart --state-dir ./plugin-state --yes --json
yoao plugins disable --state-dir ./plugin-state --yes --json
yoao plugins uninstall --state-dir ./plugin-state --yes --json
```

升级插件版本时，须在新状态目录中按新制品重新 `prepare` 并准备资产，再执行升级命令：

```bash
yoao plugins prepare --config new-deployment.json --state-dir ./new-state --json
yoao plugins upgrade --from-state ./plugin-state --state-dir ./new-state \
  --qualification new-report.json --yes --json
```

升级会创建新的安装记录与 Registry 身份；旧安装须在项目切换并满足依赖和排空条件后再卸载。

从插件市场更新时，平台先探测候选实例，再用一张固定的 PNG 图片执行推理。只有两项都通过才会切换项目绑定。如果新旧实例都在读取试跑图片时失败，请先检查部署日志中的图片下载和解码错误，不要直接删除旧实例。

### 在详情中跟踪更新

点击「检查上游更新」时，平台按实例的实际来源和目标设备检查。容器标签解析为镜像摘要。uv 实例比较插件目录的源码摘要；同版本代码发生变化会提示更新，只改动仓库中的其他插件不会触发更新。SSH 实例使用远端平台信息。

「一键更新」使用检查时固定的候选，不会跟随之后移动的分支。非官方来源每次更新都要重新核对并授权。检查失败后，当前实例继续运行，旧候选失效。请根据提示核对节点、路径和设备后重新检查。

更新新增面板、扩大可用场景或增加写提案权限时，需要重新核准。只改面板文案不会扩大权限，但仍需遵守来源授权规则。候选通过试跑并完成切流前，工作台不能发现或调用它。切流前打开的提案需在新面板中重新生成。

如果候选的初始视图不合法，部署器会退回原版本并重新试跑。若原版本也未通过复测，平台会停流并告警。此时不要按「回滚成功」处理；先核对部署任务中的失败原因和实例状态，再恢复服务。

切流完成后，详情会切换到新实例。核对安装 ID 和运行版本后，可直接修改更新策略或再次检查上游。打开旧链接时，平台会定位到替换它的新实例。若新实例还不可见，请刷新列表，不要向旧实例提交变更。更新回滚后仍操作原实例。

选择「空闲兼容时自动」后，若检查时仍有推理请求在执行，详情会显示顺延时间和原因。顺延不会新建部署任务。请求结束后，调度器会在下一次检查时重新评估。刷新详情不会改变上次检查确定的镜像摘要。

### 插件市场更新超时

如果更新在切换项目绑定时失去连接，请保留两个实例和原部署节点的状态目录。不要手动删除容器、停止进程或重新提交更新。平台未确认切流结果时，节点会阻止再次更新或卸载，手动确认也不能解除这项限制。

恢复平台连接后，在原节点重启部署器。部署器按原作业核对两个安装 ID 和项目绑定，不会重复切流。若切流已提交，新请求发往新实例，已开始的请求仍由旧实例处理。等旧请求结束后再退役旧实例。远端节点处于已配对且指纹一致状态时可直接复用配对密钥执行核查与清理（指纹漂移或解绑后须先重新配对）。只有平台确认切流已终止且候选没有项目引用，才可清理候选。

远端切流已提交且管理员完成核查后，更新详情显示切流已完成。原作业仍保留中断或失败记录。旧实例是否退役，请核对核查后的卸载作业。

## 相关页面

- [历史清单与本地收据迁移](./legacy-migration)
- [模型服务注册（全局注册表）](/user-guide/superadmin/ml-backend-registry)
- [模型回流与默认预标](/user-guide/online-learning/models)
- [Inference runtime 与路由](/api/guides/inference-runtime)
