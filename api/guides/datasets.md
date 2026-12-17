---
title: 数据集上传与扫描
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-16
---

# 数据集上传与扫描

基路径 `/api/v1/datasets`；引用样本备用来源位于 `/api/v1/dataset-items/{item_id}/reference-replicas`。客户端须使用服务端返回的上传地址、item ID 与文件 URL，勿按数据集名称拼接对象键。

## 生命周期归档与恢复

`GET /datasets` 支持 `state=active|archived|all`（默认 `active`），响应含 `archived_at`/`archived_by`/`lifecycle_revision`。归档/恢复需创建者项目管理员或超管 + `datasets:write`：

| 端点 | 契约 |
| --- | --- |
| `POST /{id}/lifecycle-preview` | `{operation:"archive"\|"restore", expected_revision}` → 5 分钟有效 `impact_token` 与各类计数（`frozen_coverage=recorded_dataset_membership_only`） |
| `POST /{id}/lifecycle` | 同请求 + `impact_token` → 更新状态并递增 `lifecycle_revision` |

- 令牌绑定操作者/Key/配置/单 SQL 快照，过期/变更/重放/忙锁返 `409`（`dataset_lifecycle_preview_*` / `dataset_lifecycle_changed` / `dataset_busy`）。
- 归档阻止业务写入（返 `409 dataset_archived`）及硬删除（须先恢复），不影响既有 Task 标注读取与已冻结版本下载；不删除物理原件。

## 直传、ZIP 与连接器导入

- **直传三步**：`POST /{id}/items/upload-init` → `PUT <upload_url>`（仅允许写 import 暂存，最终托管键拒签客户端 PUT）→ `POST /{id}/items/upload-complete/{item_id}`。上限 **5 GiB**；complete 读全量算 SHA-256 条件建最终对象并回读验证；同数据集已核验重复返 `409`（含 `duplicate_of`）；不确定写入留责不自动重试。
- **ZIP 与连接器**：`POST /{id}/items/upload-zip` 仅接受单个 `multipart` `file`（请求体 ≤ `200 MiB + 64 KiB`，ZIP ≤ 200 MiB、≤ 5000 文件、单文件 ≤ 100 MiB）；连接器走 `POST /{id}/import-from-connection`（AsyncJob，受理时冻结文件/字节总额度）。

### 大文件分片续传

浏览器与 Python SDK 在单文件达到 32 MiB 时使用此流程。沿用 `datasets:write` 和 `upload-init` 返回的 `item_id`。选择分片后不要再使用整文件 PUT 地址。

1. 按文件顺序切成 8 MiB 的分片，末片可以较小。向 `POST /{id}/items/upload-parts/{item_id}` 提交 `action="prepare"`、`size_bytes`（以字节计，最小 1 字节，最大 5 GiB）及 `sha256`（逐片 SHA-256 小写十六进制字符串数组，最多 640 项）。
2. 保存响应中的不透明 `upload_id`。对 `parts` 列表中的每个 `{number,url}`，用不带平台授权头的 PUT 发送对应分片。编号从 1 开始，`x-amz-checksum-sha256` 请求头为该片 **32 字节摘要** 的 Base64。签名有效期 900 秒。中断或地址过期时，携带 `upload_id` 和原始清单重新 prepare，只会返回缺片。
3. 在同一路径提交 `action="finish"`、`upload_id` 和原始清单。若 prepare 或 finish 返回 `ready=true`，可直接调用 `upload-complete` 确认入库。分别保存初始化与确认阶段的 `Idempotency-Key` UUID，重试时复用原阶段的键。放弃尚未合并的传输时改用 `action="abort"`。
4. 缺片返回 `409 upload_parts_incomplete`，清单、绑定或校验不匹配返回 `409 upload_parts_mismatch`。分片已过期且没有合并结果时返回 `410 upload_parts_expired`，丢弃旧断点后重新上传。只对 `409 detail.reason=dataset_busy` 退避重试当前阶段。内容重复的 `duplicate_of` 无需重传。

API 每进程同时处理最多 10 个数据集上传或扫描请求。排队超过 10 秒返回 `503 dataset_upload_capacity` 和 `Retry-After: 2`。签名 PUT 直接发送给对象存储。ZIP 导入每批最多并行封存 3 个成员，连接器每进程最多并行两个独立作业。

## 补生成视频元数据

`POST /{id}/backfill-media` 返回 `202` 和 `job_id`。提交任务且仍有数据集管理权限的用户可用 `GET /{id}/backfill-media/{job_id}` 查询本次任务。状态为 `pending` 或 `running` 时继续查询，收到 `ready`、`failed` 或 `canceled` 后停止并刷新文件列表。任务失败时 `error_code` 提供可公开的错误码，未知原因统一返回 `media_backfill_failed`。回执不包含原件授权信息或 Worker 日志。

## 扫描 {#扫描}

`POST /{id}/items/scan` 扫描固定 `storage_scan_prefix` 与稳定托管根（新建为 `__aap_managed_datasets__/<dataset UUID>/`，改名不改根；`_objects/` 为平台保留区，手工文件放其外）。补登记已有托管对象，跳过已登记路径，ETag 仅作观测不写成 `content_hash`；不用于服务器目录原地引用。回填见[内容身份与兼容回填](/dev/concepts/storage-connections#内容身份与兼容回填)。

## 工作台分页、Scene 与个人动态视图

以下 GET 均需 `datasets:read`：

- `GET /datasets?location_id=...`：按获授权位置过滤唯一数据集（无权返 `404`）。
- `GET /{id}/items`（`limit` 1–200）：支持 `search`（≤200 字符）、`source_id`、`scene_id`（直按 `DatasetItem.scene_id`，失效 Scene 返 `404`）、`availability`、`media_type`、`extension`、`dimension_state`、`min/max_width/height`。每项 `availability`（`verified`/`missing`/`changed`/`preview_only`/`unavailable`/`unverified`）基于已保存观测与 Agent 心跳，**不触发实时探测**，且不能替代严格读取层鉴权。
- `GET /{id}/items/{item_id}/preview`：鉴权流（`no-store`，不支持 Range），不读外部原图；`GET /{id}/workbench` 返回可用性计数、来源与可见关联项目；`GET /{id}/training-versions` 列出有管理权项目的关联冻结版本；`GET /{id}/scene-options`（`limit` 1–100，支持 `selected_id`）轻量查场景。
- 项目上下文标签统计复用 `POST /projects/{pid}/data-manager/summary`（`filter_json={"field":"dataset.dataset_id","op":"eq","value":"<uuid>"}`）。

### 组合筛选与个人动态视图

- `extension` 大小写不敏感（`jpeg`/`jpg` 同组）；宽高范围 1–10,000,000 像素（反向或与 `dimension_state=unknown` 并用返 `422`）。
- 个人视图端点 `GET/POST /{id}/saved-views`、`PUT/DELETE /{id}/saved-views/{view_id}`（每用户每数据集上限 **100 项**，名称 1–120 字符，重名/超限返 `409`；仅存筛选条件不存分页/样本快照）。训练冻结须向[按数据集筛选定义冻结](training-datasets.md#按数据集筛选定义冻结)提交具体 `dataset_filter`，不可只传视图 ID。

## 图片质量运行与固定范围批量复核

基路径 `/datasets/{dataset_id}/quality-runs`（数据集管理员；GET 需 `datasets:read`，POST 需 `datasets:write`）：

| 端点 | 契约 |
| --- | --- |
| `GET/POST /quality-runs`、`GET /{run_id}`、`POST /{run_id}/resume` | 每数据集仅 1 个活动运行（冲突 `409`）；默认尺寸 `64..8192`（允许 `1..100000`），单次上限 **10,000** 成员；`duplicate_count > 1` 仅据完整字节 SHA 判定 |
| `GET /{run_id}/results`、`POST /{run_id}/results/{result_id}/review` | 按 `finding`/`review`/`sha256` 过滤分页；复核传 `{state, note, expected_revision}`（冲突 `409`），仅改证据决定不改原图/任务 |
| `POST /{run_id}/review-batches/preview` → `/{batch_id}/execute` → `/{batch_id}/resume` | `scope=selected`（1–200 项）或 `filtered`（≤ 10,000 项）；预览有效 **10 分钟**（每人每轮 ≤ 20 个未确认预览）；`execute` 传 `{scope_digest, range_policy:"snapshot"}`（`kind=dataset_quality_review`）；冲突/阻止项终态为 `partial` |

## 引用样本备用来源

基路径 `/api/v1/dataset-items/{item_id}/reference-replicas`（及 `/reference-replica-candidates`）：当前同时管理两端来源的管理员可显式关联同数据集内已核验同 SHA-256 与同大小的图片（GET 需 `datasets:read`，写需 `datasets:write`，归档数据集只读）。

- `priority` 0–1000（默认 100，数字小优先）；获授权完整缓存优先于源读取；每个候选完整校验后才交付，不拼接多源字节。
- 关联不产生传递授权：任务读者仅可读原任务准确内容，不可枚举备用来源；新完整缓存留存须原来源与备用来源策略均允许。
