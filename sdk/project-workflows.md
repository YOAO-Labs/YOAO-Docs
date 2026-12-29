---
title: 项目、批次与数据运维
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-29
---

# 项目、批次与数据运维

| 资源 | 扩展入口 | 权限与范围 |
| --- | --- | --- |
| `projects` | `query`、`readiness`、类别维护、关联、转移、孤儿清理 | `query` 按可见项目；维护需管理权；转移仅 `super_admin` |
| `batches` | 分派、切分、管理锁、送审、批量归档/删除 | 核对项目/批次与项目职责；导出另需 `export.annotations` |
| `datasets` | 连接器导入、扫描、媒体/尺寸/场景回填、`sniff-axis` | `project_admin`/`super_admin`；数据集目录全局可读 |
| `project_performance` | `members`、`member`、`events`、`export_members` | 项目负责人/超管（普通成员不可查他人） |
| `search` | `search.query` | 每类独立 `limit`；任务按分派/批次/协作视频过滤 |
| `guide_assets` | `upload`、`content`、`delete` | 单次认证字节上传/删除需管理权；`content` 按项目可见性认证直返字节 |
| `failed_predictions` / `predictions` / `annotations` | 失败重试/隐藏/恢复、`purge`、`annotations.import_file` | 管理权与具体 API key scope 分别校验 |

## 项目查询、清理与转移

- `projects.query` 使用纯 Keyset 游标分页（`limit` 1–100、`cursor`、`include_total`）；`readiness` 仅检查配置/数据/成员就绪，不证明执行器在线。
- 类别重命名即使指定 `tool_unit_id`，同名 annotation 也会跨项目任务更新。`cleanup_annotation_orphans`（默认 dry-run）停用已删类别标注并剪除无效属性；`cleanup_orphan_tasks` 清理无数据来源任务（预览只有计数无 CAS token）。
- `transfer` 仅限超管，目标须为启用 `project_admin`；注意勿混用 user / dataset-item / task / membership UUID。

## 批次分派、切分、送审与批量动作

```python
from yoao import BatchDistributionRequest, Client, ReviewedBatchDistribution

with Client() as client:
    req = BatchDistributionRequest(batch_ids=["<batch-uuid>"], annotator_ids=["<user-uuid>"], only_unassigned=True)
    preview = client.batches.distribution_preview("<project-uuid>", req)
    result = client.batches.distribution_apply("<project-uuid>", ReviewedBatchDistribution(
        **req.model_dump(), preview_version=preview.preview_version,
    ))
```

- **分派与切批**：分派须原样带回 `preview_version`（`409` 重预览不自动重发）；单批 assignment 传 `null` 清除职责，`only_unassigned=False` 才覆盖已有分派。`split` 仅切未归类/默认批次任务（`id_range.item_ids` 为 dataset-item UUID，scene 项目须 `by_scene`，份数不得超可切任务数，无幂等键）。
- **批量操作与送审**：`bulk_archive`/`bulk_delete` 遇 `failed` 非空先输出完整 JSON 再退出 `1`（只重试失败 ID）；`force` 删除会重置任务并清预测。`submit-review` 按块提交（可能触发 Mask QC），`remaining > 0` 时 CLI 输出完整回执后退出 `1`。
- **LiDAR 导出预检**：需 `export.annotations`，最多返 200 条 issue，不生成绑定后续导出的摘要。

## 数据集连接器导入与回填

```bash
yoao datasets import-from-connection "$DATASET_ID" --body import.json --yes --json
yoao datasets backfill-scenes "$DATASET_ID" --mode auto --dry-run --json
yoao datasets sniff-axis "$DATASET_ID" --json
```

- 连接器导入返 HTTP 202 + `job_id`（需显式用 `jobs` 跟进）；`scan` 为同步入库后异步排队媒体（返回 `new_items` 不代表媒体就绪）；`sniff-axis` 虽为 POST 但只读不改配置；`backfill-scenes` 默认 `dry_run=False`。
- `backfill-dimensions` 与 `backfill-media` 返回持久回执（按 `job_id` 查询进度，非 `dataset_id`；媒体回填可用 `datasets.get_backfill_media_status` / `yoao datasets backfill-media-status "$DATASET_ID" "$JOB_ID"` 轮询）；响应丢失时复用首次提交前保存的 `--idempotency-key`；回执为 `failed`/`canceled` 退出 `1`。

## 指引图片、绩效与部分导入

- **指引图片单次认证传输**：PNG/JPEG/WebP/GIF/SVG，≤ 5 MiB；`guide_assets.upload`（`yoao guide-assets upload`）单次认证直传原始字节并立即登记（无幂等键，不确定先查项目 `guide_assets`）；`guide_assets.content`（`yoao guide-assets content`）按项目可见性直接认证读取字节，不再签发外部签名 URL；`delete` 仅解除本项目引用，末引用由后台退休清理。
- **绩效与看板**：`project_performance` 默认 `Asia/Shanghai`、最多 90 本地日，保留 `null`/`partial`/`unknown`（勿用 0 替代缺失证据）；CSV 导出忽略 `cursor`/`limit` 导出全筛选集。成本面板仅超管可见。
- **失败预测与标注导入**：`failed-predictions` 列表另需 `predictions:read`，`retry` 最多 3 次返回 `failed_id`（非 Job ID）。`predictions.purge` 默认仅清 `external_import`（先 `--dry-run`）。`annotations.import_file` 仅接受单个 ≤ 64 MiB 原生 JSON（需 `annotations:write`），`overwrite` 只替换导入标注不改人工标注；同步返回部分回执，`errors` 非空时 CLI 退出 `1`（勿重复导入取回执）。
