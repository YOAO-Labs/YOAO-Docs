---
title: 安装官方与自定义推理插件
description: 超级管理员通过插件市场多节点部署器或 yoao plugins CLI 准备、构建、资格核验、批准资产、重启、升级与卸载推理插件
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-19
---

<span id="可安装推理插件" aria-hidden="true"></span>

# 安装官方与自定义推理插件

超级管理员可按目标环境选择四种受控接入方式：已有服务只填 `IP:端口` 地址直连、本机一键部署（Docker 容器或无 Docker 的独立 `uv_venv` 环境）、免预装远端 Runner 的按需 SSH 安装，以及无 SSH / 离线主机的手动命令与完整离线包。平台 API 永不挂载 Docker Socket，也不会自动发现外部进程。

## 1. 地址直连已有推理服务

在插件市场点击「连接已有服务」或在项目内发起连接，输入服务 `IP:端口` 即可自动探测 `/health` 与 `/setup` 能力：

- **保留平台会话**：服务要求 Bearer 令牌或令牌输错时，返回可识别的服务认证错误并**保留当前平台登录会话**，不会触发平台退出或静默降级为匿名请求。
- **断点续办与直达试跑**：网络中断重试先核对目标身份不重复注册；已登记但未绑定项目服务池时可直接续办启用，试跑直接进入 `/projects/:id/preannotate`（单张试跑无业务写入）。
- **无侵入解除连接**：解除连接仅停止平台派发并移除登记，不读取宿主日志、不停止外部服务进程。

## 2. 通过本机与多节点部署器安装（Docker 与 `uv_venv`）

初始化器（`scripts/ops/yoao_host.py`、`infra/systemd/yoao-plugin-deployer.service.in` 与 `infra/compose/docker-compose.plugin-deployer.yml`）自动配置非 root `plugin-deployer` Runner 与独立令牌文件 `PLUGIN_DEPLOYER_RUNNER_TOKEN_FILE`（仅 API 与目标 Runner 可读，普通 Celery Worker 隔离）。在插件详情页选择安装位置后，设备和端口默认自动分配：

- **容器模式（`container`）**：Runner 将标签解析为固定 `@sha256` 摘要，核验启动回执、实际设备、权重与模型能力后开放试跑；失败自动清理未激活容器并释放端口。支持 `resolve-image`、`nodes/{deployment}/{check,onboard}` 与受控 `build_plugin_image`。
- **无 Docker 的独立 `uv_venv` 模式**：仅允许受控包根目录白名单内的受信任官方插件包，由 `yoao._plugin_uv` 创建隔离虚拟环境并持久化类型化 OS 进程身份（`pid`、`pgid`、`start_ticks`、`host_boot_id`、`launch_generation`、`lockfile_sha256`）。依赖锁不变时直接复用环境不重建；拒绝旧代回执停止新实例；CUDA 无卡时显式拒绝不静默回退 CPU，停止后完整回收进程树并释放显存。
- **目标机制品解析与权重缓存**：按目标机的 `os`、`arch`、`device` 与 `python_version` 解析官方目录矩阵（不支持则明确列出已发布目标）；`PluginArtifactCache` 在下载前执行磁盘预检与 SHA-256 校验，支持断点续传、跨兼容版本共享权重、独立于缓存命中的许可/授权范围校验以及按引用计数清理（卸载时绝不误删仍在用权重）。

## 3. 按需 SSH 远端安装与离线交付包

- **免预装 Runner 的按需 SSH 安装**：核对主机指纹（`POST /api/v1/admin/plugin-deployments/ssh/fingerprint`）、目标架构、磁盘、端口、驱动与已有制品。容器镜像已存在则复用，否则优先远端直拉，最后才经 SSH 流式执行 `docker save | docker load`（缓存命中或远端直拉时经 SSH 传输的镜像正文为 0 字节）；同时支持远端 `uv_venv` 校验安装。临时密码或私钥仅在内存单次限时使用、不落盘、不入队列/日志，安装完成后立即断开 SSH；后续查看日志、重启、更新与卸载按安装身份核验后重新授权。
- **远端推理受限 SSH 数据通道**：分开核验「平台 → 模型」与「模型 → 输入」双向可达性。若目标主机仅可出站 SSH 而无法直连对象存储回程，平台按需建立仅暴露指定授权输入的受限转发通道（绑定项目、作业、对象版本、内容摘要与有效期），不转发完整 API、对象存储或宿主目录，且绝不向远端传递 `127.0.0.1` 或本地路径。
- **手动命令与 Runner 离线包（`/api/v1/admin/plugin-bundles/*`）**：无 SSH 访问时可复制与离线包共用同一解析结果的在线启动命令，或由有权访问制品的 Runner 按目标架构流式打包容器镜像归档 / `uv_venv` 锁定依赖包与可分发必要权重（附 `SHA256SUMS`、启动脚本与说明，不含平台凭据，启动禁止隐式拉取）。受限许可权重（如 AGPL 未获再分发许可）单独列出合法获取方式与目标机校验步骤，缺件绝不标为完整包。

## 4. 单路径样本门禁更新与自动回滚

推理插件的手动检查、定时巡检与空闲自动更新统一走 `/api/v1/admin/plugin-deployments/updates/*` 与 Runner `update_inference_plugin` 同一作业锁与修订链路，详情页分开展示上游可用版本、已安装版本、实际运行版本与上次成功检查时间：

- **更新策略**：默认 `notify_only`；`auto_compatible_idle` 仅在实例空闲且兼容时自动更新；`follow_dev` 不等于自动执行；`pinned` 不跟随；`external_manual` 仅提示。权限扩大、主版本不兼容、严格档审批与 SSH 重新授权均不能被定时入口绕过。
- **切流与回滚安全**：先固定原配置与候选制品，同摘要自动跳过不重复传输。双实例模式以独立端口启动候选，单卡模式先提示中断并按 `disable → quiesce → 核实退出` 替换。候选必须通过独立探活与固定样本真实推理才执行单次路由与项目绑定切换（旧任务不换版）。若样本推理失败，自动恢复旧制品并复测；若回滚复测仍失败，平台停流并置告警状态 `rollback_failed_halted` 等待人工核查。

## CLI 前置条件与环境隔离

- 非 root 的 Docker 管理员账号；托管容器沿用操作者的 UID/GID，每个安装使用独立的私有状态目录（权限 `0700`）。
- 显式非 `host` 的 Docker 网络与已加载的不可变 OCI 摘要镜像（`@sha256:...`）。
- GPU 插件另需 NVIDIA Container Toolkit、平台已配置的 `gpu_resource_id` 与物理 `physical_gpu_uuid`。
- 使用 Python 3.11+ 从可信 wheelhouse 或私有源安装 `yoao-sdk[plugins]`；部署 extra 不包含 Torch 或模型权重：

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install --no-index --find-links /path/to/wheelhouse 'yoao-sdk[plugins]'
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
    "plugin_id": "libreyolo",
    "version": "0.1.0",
    "publisher": "实际发布者",
    "license": "实际制品许可证",
    "artifact": "registry.example/libreyolo@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "sdk_compatibility": "0.1.0",
    "entrypoint": ["my-libreyolo-plugin", "serve", "--host", "0.0.0.0", "--port", "8000"],
    "capabilities": ["inference", "detection", "managed_models"],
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
    "resource": { "device": "cuda", "memory_mb": 16384, "gpu_memory_mb": 8192 },
    "asset_manifest_sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "managed_model_compatibility": [
      {
        "framework": "libreyolo",
        "format": "libreyolo-native-state-dict-1.0",
        "runtime_device": "cuda"
      }
    ],
    "allowed_asset_sources": ["https://assets.example"]
  },
  "gpu_resource_id": "gpu-worker-1",
  "physical_gpu_uuid": "GPU-12345678-1234-1234-1234-123456789abc",
  "network": "aap-plugins",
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
- **安装 API 与幂等性**：底层集合为 `/api/v1/admin/ml-integrations/plugins/installations`，生命周期变更需携带 `expected_revision`（安装 UUID 兼作重试幂等键）。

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

## 停用、重启、升级与卸载 {#instance-recovery}

- 停用阻塞新请求，但 `disabled` 不等于 `safe_to_stop`。存在追踪作用域或未决显存租约时，须先安全排空并等待租约硬期限过期，否则 `disable` 会保留原状态并返回冲突。
- 若本机 CPU 模式的独立 uv 进程异常退出，请保留部署器状态目录，在原节点选择重启、停止或卸载。部署器须确认系统没有重启、原进程和进程组都已消失且端口空闲。平台核对当前作业、启动身份和修订后才允许继续。端点超时本身不能证明进程已退出。此路径不适用于 GPU 或 SSH 实例。
- SSH 启动后失联，先刷新插件市场，核对实例、修订和主机指纹。「查看日志」和「更新预授权核验」只读，不会恢复流量或解除核查。要接收请求，选择「恢复并启用远程实例」并重新授权。部署器核对原作业与远端进程，不会另起一个实例。只需清理时，选择停止或卸载。
- 若启动身份不匹配，请保留状态目录并核查目标机。CUDA 设备、驱动或镜像变更后，须重新通过资格核验。若本机容器重启回包丢失，在原节点重启部署器，或使用原状态目录重试 `restart`。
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

点击「检查上游更新」时，平台按运行实例所在机器的系统、架构、设备和运行方式选择制品。SSH 部署使用远端机器的信息。容器标签在检查时解析为镜像摘要。独立 Python 环境还要匹配 Python 版本、启动入口、依赖锁、下载地址和安装包摘要。

点击「一键更新」会使用本次检查选定的制品。若发布方移动了标签，重新检查才能选用新摘要。若新目录缺少安装包、摘要或匹配的目标，旧候选会失效，当前实例继续运行。看到缺少目标信息时，先确认部署节点在线并已上报目标平台，再重新检查。手动指定源码目录不等于通过官方制品校验。

切流完成后，详情会切换到新实例。核对安装 ID 和运行版本后，可直接修改更新策略或再次检查上游。打开旧链接时，平台会定位到替换它的新实例。若新实例还不可见，请刷新列表，不要向旧实例提交变更。更新回滚后仍操作原实例。

选择「空闲兼容时自动」后，若检查时仍有推理请求在执行，详情会显示顺延时间和原因。顺延不会新建部署任务。请求结束后，调度器会在下一次检查时重新评估。刷新详情不会改变上次检查确定的镜像摘要。

### 插件市场更新超时

如果更新在切换项目绑定时失去连接，请保留两个实例和原部署节点的状态目录。不要手动删除容器、停止进程或重新提交更新。平台未确认切流结果时，节点会阻止再次更新或卸载，手动确认也不能解除这项限制。

恢复平台连接后，在原节点重启部署器。部署器按原作业核对两个安装 ID 和项目绑定，不会重复切流。若切流已提交，新请求发往新实例，已开始的请求仍由旧实例处理。等旧请求结束后再退役旧实例。SSH 节点需要重新授权才能操作远端实例。只有平台确认切流已终止且候选没有项目引用，才可清理候选。

SSH 切流已提交且管理员完成核查后，更新详情显示切流已完成。原作业仍保留中断或失败记录。旧实例是否退役，请核对重新授权后的卸载作业。

## 相关页面

- [历史清单与本地收据迁移](./legacy-migration)
- [模型服务注册（全局注册表）](/user-guide/superadmin/ml-backend-registry)
- [模型回流与默认预标](/user-guide/online-learning/models)
- [Inference runtime 与路由](/api/guides/inference-runtime)
