---
title: 讨论、缺陷报告与质量处理
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-01
---

# 讨论、缺陷报告与质量处理

| 命名空间 | 核心入口 | 关键约束 |
| --- | --- | --- |
| `comments` | `list`/`page`/`task_page`/`discussion_page`、`create/update/delete`、附件上传/下载 | 按当前任务可见性鉴权；修改/删除另校验作者或管理权限 |
| `annotation_history` | `annotation`、`task` | 未分页、最新在前（含软删除）；非可恢复快照 |
| `bug_reports` | `list`/`list_mine`/`get`、`create/update/delete`、`comment`、`cluster`、截图 | 提交者仅管自身内容；平台管理员访问全局队列 |
| `mask_formats` | `list(project_id, direction=..., target=...)`、`export_preflight`、`upload_init/bytes`、`import_preflight`、`execute/get/resume_import` | 统一 `FormatDescriptor` 目录（`GET /projects/{project_id}/formats`）；15 分钟有效回执 + `plan_digest` + 有损确认 |
| `mask_qc` | `run`、`issues`、`compare/content`、修复计划/执行/恢复/回滚 | 审核权限 + 实际任务归属；版本/摘要/有效期与部分结果 |
| `point_cloud_quality` | `runs`、`issues`、`evaluations`、`promote` | 冻结人工评审样本；晋升须匹配基线 revision/digest |

## 讨论与历史

```bash
yoao comments page "$ANNOTATION_ID" --limit 20 --json
yoao comments discussion "$TASK_ID" --limit 20 --json
yoao annotation-history annotation "$ANNOTATION_ID" --json
```

- **分页与权限**：新 `page`/`task_page`/`discussion_page` 用 `limit`（1–200）+ 不透明 cursor（改条件须重置）；混合流以服务端 `actions` 为准，勿凭作者 ID 推断编辑权。历史按标注实际所属任务鉴权，不认冗余 `project_id`。
- **写入与附件**：空正文须带附件或画布内容；无幂等键，网络不确定先重读防重复。附件分两步：`upload_attachment`（15 分钟 PUT URL，无 complete）返回 metadata 后显式写入 `AnnotationCommentCreate.attachments`；`download_attachment` 校验 302 后用无平台认证连接完整下载（5 分钟有效，失败保留旧文件）。

## 缺陷报告

- **权限边界**：普通账号仅可读写自身报告且改 `title`/`description`/`severity`（不可显式置 `null`）；`project_admin`/`super_admin` 访问全局队列，可改状态/分派/重复关系/处理结果（`duplicate_of_id`/`assigned_to_id`/`fixed_in_version`/`resolution` 显式 `null` 表示清除），混入无权字段整体拒绝。
- **行为约束**：`list` 支持 `limit` ≤ 200 与 `--markdown` 导出；`delete` 永久删除；`cluster` 最多计算 50 条新报告建议不自动合并。提交者评论已关闭工单可重开为 `triaged`（≤ 5 次/天，总评论 ≤ 60 次/小时）。
- **截图**：PNG/JPEG/WebP，`upload_screenshot` 客户端预检 ≤ 10 MiB，返回 metadata 后再创建报告。

## Mask 格式导入与导出

`export_preflight`（需 `export.annotations`）给出有损/跳过预估（参考用，不绑定后续导出）。导入严格五步：

1. `upload_init` → 15 分钟有效 PUT URL 与 `object_key`；
2. `upload_bytes` → 无平台凭据、不跟随重定向直传（仅 2xx 成功）；
3. `import_preflight` → 传 `object_key`、实际 SHA-256、`format_id`、`mapping`、`options`，得 `import_id`、`receipt`（15 分钟有效，repr 隐藏）与 `plan_digest`；
4. 核对 `losses`/`skips`/`warnings` 后调 `execute_import(receipt=..., plan_digest=..., confirm_lossy=...)`；
5. 同时跟踪导入领域状态与 `async_job_id`；过期/冲突不自动重刷，`resume_import` 仅用于服务端允许恢复的失败项。

## Mask QC 与点云质量

- **Mask QC**：项目扫描需管理权，`task_ids`/`annotation_ids` 需审核权；`compare_content`/`issue_region_content` 返回 COCO RLE JSON（`tracker_candidate` 走 `video_tracker.get_mask_content(candidate_job_id, digest)`）。`dry_run_repairs` 持久化计划与 15 分钟 actor-owned receipt；执行/回滚均需 `plan_digest` / `expected_result_digest`（`409` 重读不自动重试）；CLI 遇 `partial`/`failed`/`cancelled`/`rollback_failed` 先输出完整 JSON 再退出 `1`。
- **点云质量**：读取需 `review.write`，project/scene 扫描需管理权。`list_issues`/`get_issue` 可能因输入变化持久化 `stale` 状态（GET 有副作用）；`wont_fix` 必填 `reason`。派发失败 `503` 保留已落库的 `reason`/`run_id`/`async_job_id`（先查再决定是否重建）。`evaluation` 冻结未过期人工评审样本（候选 `PointCloudQualityConfig` 严格拒绝未知字段）；`promote` 须由管理者显式调用并校验基线 revision/digest。
