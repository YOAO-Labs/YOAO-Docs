---
title: 注册与启用训练器插件
description: 使用 yoao plugins trainer CLI 与平台管理接口注册、核验资格、启用、停用和退役训练器插件
audience: [super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-19
---

# 注册与启用训练器插件

在线学习训练由平台 `training-supervisor`（`apps/training-executor`）调度独立训练器插件执行。无论是官方插件（`yoao.trainer.ultralytics`、`yoao.trainer.libreyolo`）还是自研插件，均须遵循「注册 → 资格核验 → 启用」三步准入流程后，项目才可选择对应训练器与模型目录。

## 准入前检查清单

- 已通过 [CLI 检查与镜像打包](../sdk/cli-and-packaging) 完成 `yoao-plugin validate` 与 `yoao-plugin trainer check`。
- 已导出 `yoao-extension-manifest/v1` 清单文件与插件 `describe` 生成的 `TrainerCapabilitiesV1` JSON。
- 容器运行模式下，制品须为不可变 `@sha256:...` 镜像摘要；节点只读资产目录已准备好与 `manifest` / `architectures` 匹配的预训练基础权重（SHA-256 严格一致）。

## 训练节点自动配置（`/api/v1/admin/training/nodes`）

在接入训练器前，超级管理员可在训练节点配置面板（支持本机、按需 SSH 与手动一次性安装命令）部署 `training-supervisor`（`yoao-training-executor@.service.in`）：

- **规范资源标识**：统一使用 `<node>/<GPU-UUID>`、`<node>/cpu-N` 与 `<node>/augmentation-preview/cpu-0`（绝不用易变的槽位序号代替物理 GPU UUID）。每个训练槽位独占独立状态目录，每节点仅运行一个 CPU 预览进程。
- **受限令牌与配对**：平台按节点、用途（`training` / `preview`）与物理设备槽位签发受限令牌（仅保存校验摘要，租约签发密钥不下发至节点）。页面明确区分已登记、已安装、已上线与可领取状态；旧登记重新配对前先核对并排空在途作业，不改写历史租约；撤权（`POST /api/v1/admin/training/nodes/{node_id}/revoke`）立即阻断旧凭据写入。
- **远端训练受限 SSH 通道**：面向仅可出站 SSH 的控制节点，执行器经受限转发通道完成领单、续租、按冻结清单增量拉取样本及回传检查点与产物（缓存命中仍校验归属、摘要与实际加载成员）；控制短暂失联可在原租约有效期内继续，无法续租时停工并保留检查点与未决租约，重连核对原尝试与物理进程后决定补传或拒绝迟到结果。

## 通过插件市场执行器试训接入（推荐）

在插件市场训练器详情页选择官方容器或可信本地包后，平台直接将资格核验交给与正式训练完全一致的 `yoao-trainer/v1` 执行器链路，**无需用户手工填写资格 JSON 或维护第二套试训协议**：

1. **配置校验与断网只读试训**：执行器依次调用 `describe`、`validate-config`，再以只读固定样本构造 `TrainSpecV1` 并运行 `train --spec … --output …`（容器模式强制 `--network=none`、输入只读；本地可信包核对入口摘要、资源、超时与进程树）。
2. **正式协议验真**：平台依据 `TrainEventV1` 的 `seq`/`kind`、`TrainReceiptV1.artifacts`、实际加载成员、退出码以及权重/检查点文件大小与 SHA-256 核验结果，并统一按 `trainer_entrypoint_digest` 绑定入口身份。试训产物严格禁止发布或进入正式模型列表。
3. **启用与版本升级**：LAN 档位试训通过后自动启用，严格档另需人工批准；无有效试训证据不能重新启用，失败可原地重试。同 `framework_id` 升级时候选失败保留旧版，存在在途或待恢复任务时阻断切版与退役。

## CLI 操作步骤

### 1. 注册训练器插件

```bash
yoao plugins trainer register \
  --manifest ./manifest.json \
  --capabilities ./capabilities.json \
  --execution-mode container \
  --source-tier official \
  --json
```

- `--execution-mode` 可选 `container`（生产推荐，绑定不可变 `@sha256:...`）或 `local_process`（`artifact` 必须为空）。
- 注册成功后状态为 `registered`，此时不能接收训练任务。

### 2. 提交资格核验报告

```bash
yoao plugins trainer qualify yoao.trainer.ultralytics \
  --expected-revision 1 \
  --report ./trainer-qualification-report.json \
  --json
```

平台校验资格报告与镜像、驱动及 `capabilities_digest` 一致后，插件状态流转为 `qualified`。可选 `--report-sha256` 显式锁定报告摘要。

### 3. 启用、停用与退役

```bash
# 查看当前清单与修订号
yoao plugins trainer list --json
yoao plugins trainer get yoao.trainer.ultralytics --json

# 启用插件（同一 framework_id 下仅允许一个处于 enabled 状态的插件）
yoao plugins trainer enable yoao.trainer.ultralytics --expected-revision 2 --yes --json

# 停用插件（阻止新实验入队，不影响历史实验与已注册模型）
yoao plugins trainer disable yoao.trainer.ultralytics --expected-revision 3 --yes --json

# 永久退役已停用的插件（不可逆，保留历史血缘与审计）
yoao plugins trainer retire yoao.trainer.ultralytics --expected-revision 4 --yes --json
```

所有变更动作均采用基于 `expected_revision` 的乐观并发控制（CAS），并记录审计日志；若返回修订冲突，先执行 `yoao plugins trainer get` 获取最新修订号后重试。

## 对应 HTTP 管理接口

基路径为 `/api/v1/admin/trainer-plugins`（对应 `yoao-sdk` 方法 `client.trainer_plugins`），仅限超级管理员访问：

| 方法与路径 | 对应 CLI | 说明 |
| --- | --- | --- |
| `GET /` | `trainer list` | 按可选 `status`、`execution_mode` 列出训练器插件及 `capabilities_digest` |
| `POST /` | `trainer register` | 注册清单与能力快照，返回 `201` |
| `GET /{plugin_id}` | `trainer get` | 读取插件详情、能力快照与资格状态 |
| `POST /{plugin_id}/qualify` | `trainer qualify` | 提交并校验资格报告 |
| `POST /{plugin_id}/enable` | `trainer enable` | 启用已核验插件（未核验返回 `422`） |
| `POST /{plugin_id}/disable` | `trainer disable` | 停用插件，阻断新训练任务准入 |
| `POST /{plugin_id}/retire` | `trainer retire` | 永久退役处于 `disabled` 状态的插件 |

## 相关页面

- [开发自定义训练器插件](../sdk/trainer-quickstart)
- [Trainer Protocol v1](../protocols/trainer-v1)
- [官方 Ultralytics 训练器插件](../official/trainer/ultralytics) · [官方 LibreYOLO 训练器插件](../official/trainer/libreyolo)
