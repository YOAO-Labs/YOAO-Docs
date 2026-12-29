---
title: yoao CLI 参考
audience: [dev]
type: reference
status: beta
last_reviewed: 2026-12-29
---

# yoao CLI 参考

`yoao` 由 `yoao-sdk[cli]` 提供（与 SDK/TUI 共用独立 SemVer，`yoao --version` 附已验证平台 target）。可直接从 PyPI 安装（离线环境使用本地 wheelhouse），详见[快速上手](./quickstart)。

## 配置与迁移

- 优先级：环境变量 `YOAO_BASE_URL` / `YOAO_API_KEY` → `~/.config/yoao/config.toml`（`yoao login` 验证后以 `0600` 原子替换）。
- 旧配置迁移：`yoao migrate-config [--json]` 复制 `~/.config/ai-annotation/config.toml` 到新路径（目标存在拒绝覆盖，不输出凭据）；旧 `AAP_*` 环境变量不自动读取。
- 顶层 `yoao -h` 按用途分组，任意命令支持 `-h`/`--help`。

## 核心命令组速查

### 能力发现与通用工作流

```bash
yoao capabilities --tag training-runs --status covered --limit 20 --offset 0 --json
yoao describe learning.runs.create --json      # 离线查看参数、schema 与约束
yoao me [--json]                               # 自检认证主体与平台角色
yoao stats [--json]                            # 可见项目聚合与 12 周趋势
yoao dashboard people [--project <id>] [--role <r>] [--period <p>] [--json]  # project_admin 必传 --project
yoao dashboard me [--period <p>] [--json]
yoao tui                                       # 启动 TUI（需 [tui] extra）
```

| 命令组 | 主要子命令与说明 | 详述 |
| --- | --- | --- |
| `notifications` / `feedbacks` / `pipelines` | `list`/`mark-read`/`clear-read`/`preferences`、`thread`/`reply`/`patch`/`delete`、`apply`/`preannotate`（`--body` 支持 `-` stdin，可传 `--idempotency-key`） | [通知、反馈与预标注](./workflows) |
| `data-manager` / `task-views` | `schema`/`summary`/`matches`/`query-objects`/`query-tracks`/`assignment-preview\|apply`/`export-tasks`；`task-views` CRUD/`query`/`tasks` | [Data Explorer](./data-explorer) |
| `files` / `scenes` | 分步任务文件上传/下载/缩略图回填；数据集场景与位姿读写 | [文件上传与数据集场景](./files-and-scenes) |
| `videos` / `task-videos` / `video-tracker` / `video-review` / `templates` / `storage` | 视频媒体与分段租约、追踪与纠错、模板与存储诊断重试 | [视频、模板与存储运维](./video-and-templates) |
| `comments` / `annotation-history` / `bug-reports` / `mask-formats` / `mask-qc` / `point-cloud-quality` | 讨论附件、缺陷队列、Mask 格式导入/QC/修复回滚、点云质量评估 | [讨论与质量处理](./annotation-quality) |
| `auth` / `account` / `api-keys` / `users` / `groups` / `invitations` / `health` / `ml-capabilities` / `system-settings` / `audit-logs` / `storage-connections` / `admin-operations` / `ml-diagnostics` / `project-ml` | 账户、凭据（敏感输出需 `--show-secret` 或 `--json`）、权限、系统设置、审计与运维 | [账户、管理与运维](./account-and-operations) |
| `project-performance` / `search` / `guide-assets` / `failed-predictions` | 成员绩效、聚合搜索、指引单次认证上传/读取、失败预测重试/放弃 | [项目、批次与数据运维](./project-workflows) |

### `yoao projects` / `datasets` / `batches` / `members`

```text
yoao projects list|create|update|delete ...          # create 支持 --template 或 --source-project
yoao datasets list [--state active|archived|all] [--has-scenes|--no-scenes] ...
yoao datasets create|update|items|delete-item|projects|delete ...
yoao datasets upload <dataset-id> ./videos --concurrency 3 --checkpoint-dir ./checkpoints
yoao datasets upload <dataset-id> ./images.zip --zip --idempotency-key <uuid>
yoao datasets backfill-media-status <dataset-id> <job-id> [--json]
yoao datasets link|preview-unlink|unlink <dataset-id> <project-id> [--idempotency-key <UUID>]
yoao datasets archive|restore <dataset-id> [--yes]   # 先预览影响再提交（JSON 预览写 stderr）
yoao batches list|create|update|delete [--force]|transition|reject|reset|distribute ...
yoao batches bulk-activate|bulk-approve|bulk-reject|bulk-reassign|export|download-voc ...
yoao members list|add|preview-role|change-role|remove <project-id> ...
```

- `datasets unlink` 自动化重放须在首次调用前生成并复用 `--idempotency-key`；已归档数据集须先 `restore` 才能删除。
- `batches delete` 若含已完成/审核/退回结果须同时 `--force --yes`；批量命令遇 `failed` 非空先输出完整 JSON 再退出 `1`。
- `members change-role` 须带 `preview-role` 返回的 `--expected-version`、`--preview-token` 与 `--reason`（409 重预检，见[成员角色变更与交接](/dev/concepts/visibility-and-permissions#成员角色变更与交接)）。

上传目录会递归展开。并发数可设为 1–8，断点目录应位于上传目录外。ZIP 使用整包幂等键，不接受断点目录或自定义并发数。详见[数据集并行上传与续传](./files-and-scenes#数据集并行上传与续传)。

### `yoao tasks` / `annotations` / `predictions` / `jobs` / `export`

```text
yoao tasks list --project <id> [--unbatched|--all-batches] ...
yoao tasks submit|withdraw|reopen|accept-rejection|skip|review-claim|review-approve|review-reject <task-id> ...
yoao annotations list <task-id> [--video-segment-id <id>] [--sensor-role <camera_*>] [--include-camera-members]
yoao annotations bulk-update --id <id>... [--class-name|--attributes-json|--z-order|--locked|--hidden]
yoao annotations import <project-id> <原生 JSON> [--dry-run] [--overwrite] [--yes]
```

#### yoao predictions {#yoao-predictions}

```text
yoao predictions import <project-id> <文件> [--format native_json|coco|yolo] [--dry-run] [--json]
yoao predictions purge <project-id> [--source-scope external_import|ml_backend|all] [--task-id <id>] [--dry-run] [--yes] [--json]
```

- `annotations import` 只导入 `annotations[]`（`--overwrite` 仅替换历史导入标注）；部分条目出错仍可能写入其余项并退出 `1`（首次调用即加 `--json` 留回执）。
- `predictions import` 追加待审预测，请求成功时即使有逐项错误也可能退出 `0`，脚本须检查 JSON `errors`；`purge` 默认只清 `external_import`，均不删正式标注。

```text
yoao jobs get|wait|cancel|retry-failed <job-id> [--yes] [--json]
yoao export project <project-id> --target <格式>... [--body <file|->] --out <路径>
    [--include-attributes/--no-include-attributes] [--video-frame-mode keyframes|all_frames]
    [--axis-frame iso|source] [--wait/--no-wait] [--json]
```

- `jobs cancel` 为协作式软取消，返回不代表已终止。
- `export project`：视频 `scope` 与点云 `lidar` 通过 `--body` JSON 发送；VOC 为同步 ZIP，须传 `--out` 且不可混选其他格式或 `--no-wait`（JSON 输出 `{"out":"..."}`，无 Job ID；批次 VOC 用 `batches download-voc`），见[范围导出与 VOC](./cookbook#_9-范围导出与同步-voc)。

### `yoao ml-backends` / `ml-registry` / `service-pools`

```text
yoao ml-backends list|get|available|enable|disable|health|pools|pool-enable|pool-disable --project <id>
yoao ml-registry list|update|delete|health|unload ...   # 仅 super-admin；token 用 --prompt-auth-token 或 --auth-token-env（旧 create 已移除，连接推理服务改走插件或 client.ml_registry.connect）
yoao ml-diagnostics overview|gpu-resources|inference-readiness|reset-gpu-ledger|observe|probe|smoke-test ...
yoao service-pools list|get|create|update|delete|member-add|member-remove|member-drain|member-resume ...
yoao service-pools drift-preview|drift-accept <pool-id> --registry-id <id> --expected-fingerprint <fp> [--enable-pool] [--yes]
yoao service-pools topology|runtime
```

- `MLBackend.id`（物理 registry ID）与 `pool_id`（逻辑服务池 ID）不可互换；registry token 禁止命令行明文传参；`drift-accept` 必须显式传预览得到的 `--expected-fingerprint`。

### yoao learning {#yoao-learning}

项目级子命令使用 `--project <UUID>`，复杂写入用 `--body <file|->`（字段同[SDK 请求对象](./python-client#请求对象与冻结身份)）；全局 `training` 子组需平台管理角色：

| 子组 | 命令 |
| --- | --- |
| `training` | `catalog`, `projects`, `runs` |
| `task-datasets` | `list`, `unrecognized-versions` |
| `datasets` | `preflight`, `create`, `list`, `get`, `retry`, `download`, `delete`, `insights`, `classes`, `compare`, `samples`, `sample`, `download-media` |
| `runs` | `catalog`, `parameter-schema`, `initialization-source`, `preflight`, `create`, `list`, `get`, `events`, `evaluation`, `telemetry`, `logs`, `download-artifact`, `recovery`, `cancel`, `resume`, `delete` |
| `recipes` | `list`, `create`, `get`, `revisions`, `create-revision`, `resolve`, `clone-candidate`, `archive` |
| `previews` | `capabilities`, `create`, `get`, `download-image`, `cancel`, `delete` |
| `models` / `releases` | `create`, `list`, `get`, `download`, `deploy`, `lineage`, `decisions`, `decide` / `list`, `create` |
| `policies` / `evaluations` | `get`, `save`, `check`, `disable`, `delete`, `triggers` / `qualification`, `create`, `list`, `get`, `compare`, `report`, `samples`, `source`, `download-image`, `cancel`, `retry`, `delete` |
| `studies` / `active-learning` | `preview`, `create`, `list`, `get`, `cancel` / `pool`, `preview`, `create`, `list`, `get`, `report`, `candidates`, `download-image`, `decisions`, `decide`, `feedback`, `create-feedback`, `cancel`, `retry` |

- 创建冻结数据集/实验须带回 `preflight_digest`，Study/主动学习须带回 `preview_digest`；`logs` 不可同时传 `--after` 与 `--before`；下载用 `--out`（JSON 输出 `{"path":"..."}`，校验失败保留原文件）。

### yoao plugins {#yoao-plugins}

需 `yoao-sdk[plugins]` extra；详细步骤与迁移见[安装与运行管理](/plugins/manage/)。

| 分组 | 命令与核心参数 |
| --- | --- |
| **推理插件** (`yoao plugins`) | `inspect-image --image <ref@sha256:...>`、`prepare --config\|--image/--name/--url/--network --state-dir`、`qualify --state-dir --fixture --asset-dir --model-approval-ref --fixture-approval-ref`、`prepare-assets`、`install --state-dir --qualification\|--qualify --yes`、`migrate-state --state-dir --manifest --image-id --yes`、`asset-approvals`、`approve-assets --state-dir --descriptor --choices --expected-revision --yes`、`status`、`disable`、`restart`、`upgrade --from-state --state-dir --yes`、`register-direct --name --url --token-file\|--auth-token --source-tier`、`probe --installation-id`、`uninstall --state-dir --yes` |
| **训练器插件** (`yoao plugins trainer`) | `list [--include-retired] [--status]`、`get <plugin_id>`、`trial --execution-mode container\|local_process [--image \| --plugin-id] [--catalog-id] [--target-resource-id] [--artifact-digest] [--auto-enable/--no-auto-enable]`、`retry-trial <plugin_id> [--target-resource-id] [--artifact-digest] [--auto-enable/--no-auto-enable]`、`trials [--trial-id \| --plugin-id] [--limit]`、`cancel-trial <trial_id> --yes`、`enable\|disable\|retire <plugin_id> --expected-revision <n> --yes`（已移除手工 `register` / `qualify`） |

## `--json` 与错误输出契约

- **CI/脚本必须用 `--json`**：stdout 仅输出单行裸 JSON（对象字段同[SDK 响应模型](./python-client#响应模型与前向兼容)，应容忍服务端新增字段）；富文本表格/进度条非稳定契约。
- **退出码**：`0` = 成功；`1` = SDK / HTTP / 网络 / 部分失败；`2` = 用法错误（含 JSON 模式破坏性操作缺 `--yes`）。
- **结构化错误**：根选项 `--error-format json`（放子命令前）将错误以单个 JSON 写入 stderr（`kind` + `status`/`code`/`detail`/`fields`/`request_id`/`retry_after`；Job 失败/超时保留 `job_id`/`job_status`），关闭 stderr 进度条，不回显输入、凭据或 traceback。
