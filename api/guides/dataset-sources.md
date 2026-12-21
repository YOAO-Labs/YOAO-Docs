---
audience: [dev, project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-21
---

# 目录来源与观测扫描

基路径 `/api/v1`。提供全模态（`image` / `video` / `point_cloud` / `multimodal`）能力发现、只读目录清单（`mode=inventory`）、可恢复扫描、两阶段预检登记、增量差异、修订/重核验/重定位、延迟 24 小时周期同步交接与视频派生出箱投递。权限要求：当前有效 `super_admin`，或数据集创建者 `project_admin` 且拥有该[存储位置](./storage-locations)使用权（读 `datasets:read`，写 `datasets:write`；无权返 `404`）。

> 扫描**不创建**样本/任务、**不读**原件字节、**不判**历史文件为 missing；扫描 → 预检 → 登记三步分离。撤回位置使用权立即阻止新扫描/登记与管理预览，已分配任务按任务权限继续读原件。

## 模态能力矩阵

`GET /dataset-sources/capabilities`（登录管理员可读）返回服务端权威能力声明：

- `modalities`：按 `data_type`（`image` / `video` / `point_cloud` / `multimodal` / `other`）声明 `mount_supported`、`scan_candidate`、`content_verified`、`registrable.{reference,managed_copy}`、`renderable.{reference,managed_copy}`、`supports_temporal_mount`、`max_bytes` 及 `formats`（含大小写无关 `globs`、`default_selected` 与 `requires_explicit_layout`）。
- `bin_point_layouts`：支持无头二进制 `.bin` 点云的固定 stride 布局定义（`xyz_f32` / `xyzi_f32` / `xyzir_f32` / `xyzrgb_f32`）。

## 核心端点一览

| 端点 | 行为与约束 |
| --- | --- |
| `GET /dataset-sources/capabilities` | 返回全模态挂载能力、默认格式胶囊与 `.bin` 点云布局枚举 |
| `POST/GET /dataset-sources`、`GET/PATCH /dataset-sources/{id}` | 创建支持可选 `Idempotency-Key` 请求头防重试重复建源；需 `dataset_id`/`location_id`/`relative_path`（禁绝对路径/`..`/符号链接）/`node_id`（裸 Celery hostname，不得带 `worker:`/`agent:` 前缀，且须为实际消费来源队列的在线扫描节点），点云 `.bin` 可传 `bin_layout`；源路径、节点与 `ownership_mode`（`reference`/`managed_copy`）创建后不可改；`PATCH` 改名/缓存策略需 `expected_revision`（活动尝试须先取消；改 `enabled` 返 `409 lifecycle_impact_required`，须走生命周期端点） |
| `POST/GET /dataset-sources/{id}/scans`、`GET /dataset-scans/{run_id}[/entries]`、`POST .../resume` | 手动扫描返 `202`（同来源活动 run 复用，`DatasetScanOut` 附 `created` 与 `initiator`）；`GET .../active-registration` 查来源级活动登记。单目录 ≤ 5,000 条 / 2s，单次运行 ≤ **50,000** 观测 / 5,000 目录（路径 ≤ 1000 字符 / 32 层），worker 软/硬限 240/300s，60s 租约。目录变更返 `directory_changed` 须重扫 |
| `GET/POST /dataset-scans/{scan_id}/registration`、`POST /dataset-registrations/{id}/{confirm,resume}`、`POST .../entries/{path_digest}/retry`、`GET .../entries` | 预检按可信文件分类分别施加读取上限（标定 4 MiB / 图像 64 MiB / 点云 512 MiB / 视频 5 GiB）读全字节存不可变回执（不建样本）；确认后逐项复读同事务提交 Item/Asset/Reference/Task（多模态同步执行增量 Scene 组帧与多视角相机链接，视频经持久化出箱 `dataset_source_media_deliveries` 异步触发 FFmpeg 元数据/时间表/首块预热），单片 ≤ 25 项或 90s，60s 租约分段续租围栏（任务硬限时适配 600s 大文件双读预算），beat 每 30s 恢复。API Key 原证明贯穿 I/O 与提交，撤权/轮换阻断写入 |
| `GET /dataset-sources/{id}/lifecycle-impact` → `POST .../lifecycle` | 传 `{action:"pause"\|"enable"\|"unregister", expected_revision, impact_proof}`（冲突 `409 source_impact_changed`）；停用/注销同事务取消活动作业，保留已提交样本，注销不可逆 |
| `POST /dataset-sources/{id}/rules/preview` → `POST .../rules` | 仅可改 `recursive`/`include_globs`/`exclude_globs`（评估 ≤ 50,000 已接纳路径，不碰外存）；确认须带 `impact_proof` 且无活动尝试，成功后阻断旧检查点与周期计划 |
| `PUT /dataset-sources/{id}/external-protection` | 登记外部原件保护责任（`expected_revision`、`responsible_party` 1–100、`recovery_method`、`recovery_reference` 禁 URL/路径）；不触发源 I/O，不证明备份存在 |

## 手动增量差异

`GET /dataset-registrations/{registration_id}/changes`（`kind=added|unchanged|changed|not_seen|excluded|unreadable`，`limit` ≤ 200）：

- 仅完整预检完成后 `comparison_complete=true`；单来源基线 ≤ 50,000、并集 ≤ 100,000（超限 `409 comparison_budget_exceeded`）。
- 摘要/资格/观测变化均列 `changed`（不自动重绑旧样本）；`not_seen` 不推断物理删除。
- **仅新增确认与延迟同步交接**：`POST .../confirm` 接受 `{scope: "all_safe"|"additions_only", enable_periodic_sync?: bool, expected_schedule_revision?: int, sync_timezone?: str}`。`additions_only` 须差异完整且有可登记新增（否则 `409`；改变范围返 `409 registration_scope_changed`；变化项返 `409 source_change_requires_rescan`）。当 `enable_periodic_sync=true` 时，交接意图绑定登记快照与根锚点并在本轮登记完成后自动创建 24 小时 `pure_additions` 定时同步计划，结果反映在 `DatasetRegistrationOut.periodic_sync_handoff`。

## 逐条登记原地图片

`POST /dataset-scans/{run_id}/entries/{path_digest}/register` 需完整 Run 与 API 节点有效 `read` 探测，返 `{item_id, created, sha256}`（同 Source/path 幂等 `created=false`，不同路径同摘要不合并；忙锁 `409 dataset_busy`；仅普通图片数据集与项目）。管理员单图预览走 `GET /dataset-items/{item_id}/content?sha256=...`（见[严格内容读取](./verified-content)）；来源预览走 `GET /dataset-sources/{id}/entries/{path_digest}/preview`（`no-store`，不需原图在线，不可用于标注）。

## 内容修订、同内容重核验与移动重定位

| 端点 | 前置与效果 |
| --- | --- |
| `POST /dataset-registrations/{id}/changes/{path_digest}/accept-revision` | 接纳 `changed/content_changed`（同路径不同 SHA），传 `{expected_generation, before_revision_id, candidate_sha256}` → **新建独立 Item/Asset 与空白 Task**，旧样本与标注不变；历史修订查 `GET /dataset-sources/{id}/revisions?path_digest=...` |
| `POST /dataset-registrations/{id}/changes/{path_digest}/revalidate` | 接纳 `changed/observation_changed`（同 SHA 观测变更）→ 同 Item/Asset 追加观测修订并推进路径头（`created=false`），原地任务按最新观测严格读取（跨路径备读仅走[备用来源](./datasets#引用样本备用来源)） |
| `GET .../changes/{old_digest}/move-candidates` → `POST .../changes/{target_digest}/relocate` | 将 `not_seen` 旧项绑定至同 SHA 未接纳 `added/ready` 新路径 → 保留原 Item/Task/Annotation，退役旧头建新头（`acceptance_kind=relocation`）；仅限同来源内移动，不改外部文件 |

## 外部 S3、SFTP、周期同步与 Agent 状态

- **外部 S3**：每页 ≤ 200、单次 ≤ 50,000 条 / 1000 页；首次核验用原始 ETag 条件 GET 并固定 VersionId（忽略条件头返 `s3_conditions_not_supported`）；排除规则按平面相对键 fnmatch（须用 `dir/*` 排除目录内容）。
- **SFTP**：须命中部署 `STORAGE_SFTP_ROOTS` 完整公钥与只读 jail（`base_path="/"`），否则 `sftp_root_not_qualified` / `sftp_host_key_mismatch`；不接入符号链接。详见[只读 SFTP 引用](/ops/deploy/docker-compose#只读-sftp-引用)。
- **周期同步**：`GET/PUT /dataset-sources/{id}/sync-schedule`（间隔 15–10080 分钟，不支持 cron/补跑，需 `expected_revision`）与 `POST .../sync-schedule/continue`（跳过本轮差异）。`new_file_policy` 默认 `manual`，设为 `pure_additions` 时仅完整无错且纯新增轮次由来源 worker 自动确认 `additions_only`；权限/配置/资格变更立即阻断停用计划。
- **Agent 状态**：获授权 Agent 来源返回数据库投影 `agent_status`（心跳超 60s 为 `offline`，不触发远端 I/O，不影响已存元数据与缓存）。扫描/预检/差异/修订账本**不随**短期 AsyncJob 30 天清理策略删除。
