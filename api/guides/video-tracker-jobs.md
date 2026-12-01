---
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# Video Tracker Jobs

视频工作台异步 AI 追踪 API（独立于批量预标 `Prediction`）：结果先暂存为 candidate，整批或局部决定接受后才写入 annotation。SDK 为 `video_tracker`/`video_review`，CLI 为 `yoao video-tracker`/`yoao video-review`（详见[视频、模板与存储运维](/sdk/video-and-templates)）。

> 创建**无幂等键**（结果不确定先查 `active`/`reviewable`）；同 job 队列重投须先过 Native 执行围栏（仅终态且日志/捕获/尝试/精确路由退役证明全部闭合才跳过，租约到期不等于后端已停）。媒体帧/分块未就绪返 `202` + `retry_after`。

## 创建追踪任务

统一入口 `POST /api/v1/tasks/{task_id}/video:track`（单源快捷入口 `POST /api/v1/tasks/{task_id}/video/tracks/{annotation_id}:propagate`）：

| 模式 | 源字段 | 语义 |
| --- | --- | --- |
| 单源延展 | 仅 `source_annotation_id`（可配 `prompt.seeds` 多目标提示） | 继承源类别/工具单位；主实例回填源轨迹，其余新建 |
| 多源批量延展 | 仅非空 `source_annotation_ids` | 读各源在 `from_frame` 的几何，接受后各自回填 |
| 无源发现 | 两源字段均省略（必填 `target_class_name` + `target_tool_unit_id`） | 文本追踪用 `model_key="sam3_video"` + `text`（可选正/负归一化 `exemplars` `[x1,y1,x2,y2]`），接受后全部新建 |

- 均使用绝对源帧；要求任务可编辑且普通标注员持有覆盖整段的 video segment lease（禁跨 segment，暂不支持折线轨迹）。响应 `event_channel` 用于订阅 `WS /ws/video-tracker-jobs/{job_id}?token=<jwt>`。

## Mask 纠错关键帧与定向重传播

1. **保存人工关键帧**：`PUT /api/v1/tasks/{task_id}/video/tracks/{annotation_id}/mask-keyframes/{frame_index}`（必填 `If-Match: W/"<version>"`，仅接受已上传验证的 `coco_rle_ref`，返回新 `ETag`；即使后续传播失败，关键帧仍保留）。
2. **删帧 / `outside` 操作**：同路径 `PATCH` + `If-Match`，`operation` 取 `delete_keyframe`（须留有其他关键帧）\| `mark_outside` \| `restore_held`（仅动 manual 区间）；返 `ETag`、`X-Resolved-Keyframe-Frame`、`X-Restored-Held`。
3. **发起纠错传播**：`POST /api/v1/tasks/{task_id}/video/tracks/{annotation_id}/correction-jobs`（冻结 `backend_id`/`model_id`/`model_key`/`segment_id`/`source_annotation_version`/`corrected_mask_digest` 与窗口）。同 task+track 仅允许一个活动纠错 job；双向拆双单窗，纠错帧本身不进候选；仅支持 bbox 的模型须显式 `allow_bbox_fallback=true`（文本模型另必填 `text`）。**纠错 job 仅允许局部 `/decisions`，整批 `accept`/`discard` 返 `correction_requires_local_decision`**。

常见冲突码：`source_version_conflict`、`corrected_mask_digest_mismatch`、`correction_job_active`、`segment_lease_changed`、`mask_prompt_unsupported`、`correction_window_exceeds_native_limit`。

## 预览、接受、丢弃、取消与刷新恢复

```http
GET    /api/v1/video-tracker-jobs/{job_id}[/preview | /mask-content/{sha256}]
POST   /api/v1/video-tracker-jobs/{job_id}/{accept,discard,decisions}
DELETE /api/v1/video-tracker-jobs/{job_id}
GET    /api/v1/tasks/{task_id}/video/tracker-jobs/{reviewable,active}
GET    /api/v1/video-tracker-jobs?project_id=&status=&model_key=&limit=20&cursor=
```

- **权限**：预览按 task 可见性；写操作限创建者或项目特权角色；管理员列表限项目管理员（自管项目）/超管（`counts` 忽略 `status`/`cursor`）。
- **`accept` / `discard`**：仅限含暂存结果的 `pending_review` / `cancelled`（`accept` 按 UUID 序锁全部源 annotation，任一变化 fail-closed 返 `409`；`discard` 幂等）。
- **`decisions`**：传 `instance_ids`、`from_frame..to_frame`、`decision`（`accept|reject`）、`job_revision`、`expected_source_versions`（覆盖人工关键帧遇 `manual_keyframe_protected` 后须传 `override_manual=true`；同决定可安全重放，返 `review_replayed=true`）。
- **`DELETE`（取消）**：停 queued/running，先提交取消再投 worker 完成退役证明（队列投递失败返 `503 tracker_retirement_redrive_unavailable`，可重试 `DELETE`）。普通追踪取消保留已算部分候选；纠错取消立即清候选但不回滚已存人工帧。**勿用 `DELETE` 回滚已接受标注**。无人处理的 staged candidate 保留 **24 小时**后自动清理。
- **状态**：`queued` → `running` → `pending_review` / `partially_reviewed` → `accepted` / `discarded`（或 `cancelled` / `failed`；`completed` 仅历史兼容）。

相关：[视频 AI 追踪架构](../../dev/concepts/video-ai-tracking) · [视频帧服务](../../dev/reference/video-frame-service#tracker-job) · [WS 协议](../../dev/reference/ws-protocol#6-wsvideo-tracker-jobsjob_id) · [视频帧服务 Runbook](../../ops/runbooks/video-frame-service)
