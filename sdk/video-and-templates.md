---
title: 视频、模板与存储运维
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-01
---

# 视频、模板与存储运维

## 视频媒体读取与下载

- **双路径区分**：`client.videos` 用 `dataset_item_id`，`client.task_videos` 用 `task_id`（任务流优先后者，二者 UUID 不可互换）；章节写操作需项目管理权。
- **有副作用的查询**：`manifest`/`chunk`/`frame` 返回 JSON 描述与短期签名 URL；HTTP `202` 表示未就绪（读 `status` 与 `retry_after`，ready 后才下载，SDK 不隐式轮询）。读 `segments` 可能建分段，读 `chunks`/`frame` 可能建缓存或预热，勿全视频高频轮询。
- **参数与下载约束**：时间表 HTTP 参数 `from`/`to`，chunk 为 `from_frame`/`to_frame`；帧默认 WebP 宽 512（可选 JPEG，1–4096）；`prefetch`/`retry` 每次上限 500 帧（`task_videos.retry` 另需 `annotations:write`）。下载走无平台凭据连接，只接受完整 200 响应（拒绝 206/重定向正文）并原子替换目标。

```python
from yoao import Client

with Client() as client:
    frame = client.task_videos.frame("<task-uuid>", 0, width=512, format="webp")
    if frame.status == "ready" and frame.url:
        client.task_videos.download_frame(frame, "frame.webp")
```

## 分段租约、AI 追踪与 Mask 纠错

```bash
yoao task-videos claim-segment "$TASK_ID" "$SEGMENT_ID" --json
yoao video-tracker tasks active "$TASK_ID" --json
yoao video-tracker tasks track "$TASK_ID" --body track.json --json
yoao task-videos heartbeat-segment "$TASK_ID" "$SEGMENT_ID" --json
yoao video-tracker jobs preview "$JOB_ID" --json
yoao video-tracker jobs decide "$JOB_ID" --body decision.json --yes --json
yoao task-videos release-segment "$TASK_ID" "$SEGMENT_ID" --json
```

- **分段与追踪状态**：创建与采纳追踪均重验分段租约；提交末段可转任务至 `review` 并触发边界质量检查；`reopen` 会清审阅证据并使质量结果 `stale`。追踪创建**无幂等键**（断网先查 `active`/`reviewable` 勿重发）；轮询领域状态 `queued/running → pending_review/partially_reviewed → accepted/discarded`（通用 AsyncJob `completed` 仅表示算完）。
- **候选决策**：保留 `job_revision`、`expected_source_versions` 与候选 digest；选择器只能用 `instance_ids + from_frame + to_frame` 或 `qc_issue_id + candidate_digest`（不可混用，409 重读不自动改选）；correction job 不可整批 accept/discard。
- **Mask 纠错三步**：`mask-upload`（`encoding="coco_rle"`, `size=[h,w]`, counts 和等于像素数）→ `mask-save`（带 `If-Match: W/"version"`）→ 重读新版本后再提交 `video-tracker tasks correct`；`bbox` fallback 须显式授权。
- **边界质量与轨迹编辑**：`track-quality` 接受须带原 `input_digest` 与完整 pair 决策（`stale` 不可接受）；轨迹合并/拆分（尤其 `delete_sources=true`）会停用源标注。

## 项目模板

```bash
yoao templates list --scope private --json
yoao projects create --name video-copy --template "$TEMPLATE_ID" --json
yoao projects create --name source-copy --source-project "$PROJECT_ID" --copy-annotation-guide --json
```

- `list` 返回未分页数组，无 CAS revision；`public` 创建仅限 `super_admin`。
- `template_id` 与 `source_project_id` 互斥；`copy_annotation_guide` 仅用于源项目（模板只复制指引 Markdown 文本，不复制 `guide_assets`）。任务/标注/数据集/成员/批次均不复制；创建与 `duplicate` 无幂等键。

## 存储诊断与视频资产重试

```bash
yoao storage health --json
yoao storage buckets --json
yoao storage video-asset-failures --limit 20 --offset 0 --json
yoao storage retry-video-asset --body retry.json --yes --json
```

- `health`/`buckets` HTTP 200 不代表全健康，须逐项查 `status`/`error`。
- 视频资产重试：`chunk` 必传 `chunk_id`；`frame` 必传 `frame_index`/`width`/`format`；`probe`/`poster`/`frame_timetable` 触发元数据生成。返 HTTP 202 仅确认排队，无幂等键。
