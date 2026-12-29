---
title: 训练器插件自动核验与启用
description: 通过在线训练执行器自动发现、试训核验、启用、停用和退役 yoao-trainer/v1 训练器插件
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 训练器插件自动核验与启用

在线学习训练由平台 `training-supervisor`（`apps/training-executor`）调度独立训练器插件执行。官方插件（`yoao.trainer.ultralytics-yolo`、`yoao.trainer.libreyolo`）与自研 `yoao-trainer/v1` 插件统一通过在线执行器完成自动试训核验与启用，不接受手工粘贴 `TrainerCapabilitiesV1` JSON 或上传冒烟报告。

## 准入前检查清单

- 自定义训练器已通过 [CLI 检查与镜像打包](../sdk/cli-and-packaging) 完成 `yoao-plugin validate` 与 `yoao-plugin trainer check`。
- 目标节点至少有一个在线训练执行器（`training-supervisor`）已通过 `/api/v1/admin/training/nodes` 完成配对并上报心跳。
- 容器运行模式下，制品须为不可变 `@sha256:...` 镜像摘要（在插件市场输入标签时平台自动解析为精确摘要）；节点只读资产目录已准备好与 `architectures` 匹配的预训练基础权重（SHA-256 严格一致）。
- 本地进程运行模式（`local_process`）无需 Docker，只要求将包含 `manifest.json`（`yoao-extension-manifest/v1`）的训练器包放置在执行器扫描目录下。

## 训练节点自动配置与本地包动态发现（`/api/v1/admin/training/nodes`）

超级管理员在训练节点配置面板（支持本机、已配对远端节点与手动一次性安装命令）部署 `training-supervisor`（`yoao-training-executor@.service.in`）：

- **规范资源标识**：统一使用 `<node>/<GPU-UUID>`、`<node>/cpu-N` 与 `<node>/augmentation-preview/cpu-0`（不用易变的槽位序号代替物理 GPU UUID）。每个训练槽位独占独立状态目录，每节点仅运行一个 CPU 预览进程。
- **槽位文件与运行状态**：本机自动配置把 `.env` 和 `.token` 写到 `<YOAO_DATA_DIR>/training/slots/<节点>/`，状态默认在 `<YOAO_DATA_DIR>/training/state/`。SSH 和手动安装的路径见[训练节点与槽位](/ops/deploy/ml-backend-maintenance#ssh-训练节点)。排查时核对 `TRAINING_STATE_DIR`，不要打印令牌或删除运行中的锁文件。
- **受限令牌与配对**：平台按节点、用途（`training` / `preview`）与物理设备槽位签发受限令牌（仅保存校验摘要，租约签发密钥不下发至节点）。页面明确区分已登记、已安装、已上线与可领取状态；旧登记重新配对前先核对并排空在途作业，不改写历史租约；撤权（`POST /api/v1/admin/training/nodes/{node_id}/revoke`）立即阻断旧凭据写入。
- **唯一登记来源（无 `local-plugins.json` 与手工重启）**：在线训练执行器自动扫描本地 `yoao-trainer/v1` 训练器包（默认扫描数据目录下的 `trainer-plugins`，可选通过 `TRAINING_LOCAL_PLUGIN_ROOTS` 冒号分隔覆盖扫描根目录），并在心跳 `runtime.discovered_local_plugins` 中上报 `plugin_id`、入口命令与 `entrypoint_sha256`、依赖锁文件 `lockfile_sha256`、`manifest_sha256`、整包 `package_digest` 及资源声明。页面填写任意路径或仅校验 manifest 哈希不能授权执行本地代码。
- **远端训练节点一次性配对与自动受限通道**：远端节点经「远端节点」（`/remote-nodes`，对应 `/api/v1/admin/remote-nodes/*`）确认主机指纹并配对一次后，配置训练节点槽位与数据通道均直接复用该节点专属受限 Ed25519 密钥（无需重复提交 SSH 密码/私钥或手工填写通道端口/TTL）。主机指纹漂移立即置 `fingerprint_mismatch` 阻断操作，解除配对立即断开通道并撤销槽位授权。平台按实际执行位置优先采用直连预签名 URL（`direct_url`），仅在直连不可达时才自动建立随机临时端口（`0`）的受限反向隧道完成领单、续租、按冻结清单增量拉取样本及回传检查点与产物（缓存命中仍校验归属、摘要与实际加载成员）；控制短暂失联可在原租约有效期内继续，无法续租时停工并保留检查点与未决租约，重连核对原尝试与物理进程（容器模式按 `container_id` 核验退出证明）后决定补传或拒绝迟到结果。个人桌面版在训练队列中会提示休眠或退出对运行中远端训练任务的影响。
- **单卡训练交接与推理条件恢复**：当训练槽位与推理插件共享同一物理 GPU UUID 时，平台执行严格的单设备训练交接，先排空并释放推理服务占用的显存再启动训练，训练结束后按设备状态条件恢复先前运行的推理服务。

## 选择即核验：通过执行器试训接入（`POST /api/v1/admin/trainer-plugins/trials`）

在插件市场训练器详情页选择容器镜像或在线节点发现的本地训练器包后，平台直接将登记与资格核验交给与正式训练一致的 `yoao-trainer/v1` 执行器链路，**无需手工粘贴能力 JSON、无需上传冒烟报告，本地包路径无需 Docker**：

1. **自动采集与断网只读试训**：执行器依次调用 `describe`、`validate-config`，再以只读固定样本构造 `TrainSpecV1` 并运行 `train --spec … --output …`（容器模式强制 `--network=none`、非 root 与输入只读；本地包模式核对冻结 `artifact_identity` 的入口、锁文件、清单与整包 `package_digest`、资源上限、超时与进程组隔离）。
2. **正式协议验真与节点范围授权**：平台依据 `TrainEventV1` 的 `seq`/`kind`、`TrainReceiptV1.artifacts`、实际加载成员、退出码以及权重/检查点大小与 SHA-256 核验结果，统一按 `trainer_entrypoint_digest` 绑定入口身份；本地包试训通过后在数据库持久化节点范围绑定的 `approved_artifact`，并由执行器在后续 `/claim` 与 `/previews/claim` 响应的 `approved_local_plugins` 中自动同步生效，无需重启执行器。试训产物严格禁止发布或进入正式模型列表，且试训通过不会自动启动正式训练。
3. **启用、重试与版本升级**：`default` 安全档位（`PLUGIN_SECURITY_PROFILE=default`）下试训通过后可按请求自动启用，`strict` 档位（`PLUGIN_SECURITY_PROFILE=strict`）下须由超级管理员显式启用；无有效试训证据不能重新启用，失败或制品变更后可通过 `POST /api/v1/admin/trainer-plugins/{plugin_id}/trials` 原地重试。同 `framework_id` 升级时候选失败保留旧版，存在在途或待恢复任务时阻断切版与退役。

## 领取时实时复核与安全边界

正式训练认领（`POST /api/v1/internal/training/claim`）与增强预览认领（`POST /api/v1/internal/training/previews/claim`）均在派发前重新校验：

- 数据库中对应训练器仍处于 `enabled` 状态且资格证据与冻结定义一致（已停用、退役或定义变更的排队任务直接取消）。
- 本地包执行模式下，执行器当前心跳上报的 `discovered_local_plugins` 与目标节点磁盘实测摘要必须与数据库 `approved_artifact` 完全匹配（含 `node_id`、`package_dir`、`entrypoint`、`manifest_sha256`、`entrypoint_sha256`、`lockfile_sha256`、`package_digest`），直接阻断审批后文件篡改、跨节点执行或已撤销训练器接单。

## CLI 生命周期管理

训练器的登记与资格核验由执行器试训自动完成（平台已移除手工 `POST /api/v1/admin/trainer-plugins` 与 `POST /api/v1/admin/trainer-plugins/{plugin_id}/qualify` 接口）。超级管理员可通过 `yoao plugins trainer` 查询状态并执行启用、停用与退役：

```bash
# 查看已登记训练器与修订号
yoao plugins trainer list --json
yoao plugins trainer get yoao.trainer.ultralytics-yolo --json

# 启用已核验或已停用插件（同一 framework_id 下仅允许一个处于 enabled 状态）
yoao plugins trainer enable yoao.trainer.ultralytics-yolo --expected-revision 2 --yes --json

# 停用插件（阻断新实验入队，不影响历史实验与已注册模型；在线执行器下次认领同步撤销授权）
yoao plugins trainer disable yoao.trainer.ultralytics-yolo --expected-revision 3 --yes --json

# 永久退役已停用的插件（不可逆，保留历史血缘与审计；在途或待恢复任务阻断退役）
yoao plugins trainer retire yoao.trainer.ultralytics-yolo --expected-revision 4 --yes --json
```

所有状态变更动作均采用基于 `expected_revision` 的乐观并发控制（CAS），并写入同事务审计日志；若返回修订冲突，先执行 `yoao plugins trainer get` 获取最新修订号后重试。

## 对应 HTTP 管理接口

基路径为 `/api/v1/admin/trainer-plugins`（对应 `yoao-sdk` 方法 `client.trainer_plugins`），仅限超级管理员访问：

| 方法与路径 | 说明 |
| --- | --- |
| `GET /` | 按可选 `status`、`include_retired` 列出训练器插件、能力摘要与 `approved_artifact` |
| `GET /{plugin_id}` | 读取插件详情、能力快照、`approved_artifact` 与资格状态 |
| `POST /trials` | 发起容器镜像或节点已发现本地包的执行器自动试训核验（返回 `202`） |
| `GET /trials` | 按可选 `plugin_id` 与 `limit` 列出近期试训作业 |
| `GET /trials/{trial_id}` | 查询试训作业状态、阶段日志、核验结果与生成的插件记录 |
| `POST /trials/{trial_id}/cancel` | 取消排队或运行中的试训作业 |
| `POST /{plugin_id}/trials` | 针对已登记或候选版本训练器原地重试试训（返回 `202`） |
| `POST /{plugin_id}/enable` | 携带 `expected_revision` 启用已核验插件（未核验返回 `422`） |
| `POST /{plugin_id}/disable` | 携带 `expected_revision` 停用插件，阻断新训练任务准入 |
| `POST /{plugin_id}/retire` | 携带 `expected_revision` 永久退役处于 `disabled` 状态的插件 |

## 相关页面

- [开发自定义训练器插件](../sdk/trainer-quickstart)
- [Trainer Protocol v1](../protocols/trainer-v1)
- [官方 Ultralytics YOLO 训练器插件](../official/trainer/ultralytics-yolo) · [官方 LibreYOLO 训练器插件](../official/trainer/libreyolo)
