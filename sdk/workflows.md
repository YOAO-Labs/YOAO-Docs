---
title: 通知、反馈与预标注
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-29
---

# 通知、反馈与预标注

本页覆盖 `notifications`、`feedbacks`、`pipelines` 的边界行为与幂等规范；完整字段见 `yoao describe <op> --json`。

## 通知管理

```bash
yoao notifications list --unread-only --limit 20 --json
yoao notifications list --cursor "$NEXT_CURSOR" --limit 20 --json
yoao notifications unread-count --json
yoao notifications preferences --json
yoao notifications delete "$NOTIFICATION_ID" --yes --json
```

- `list` 与 `jobs list` 均使用纯 Keyset 游标分页（`--cursor`、`--limit`，默认仅首页计算 `total`，可用 `--include-total` / `--no-include-total` 控制，不再支持 `--offset`；非法游标返 `422`）。`notifications list` 单页上限 100 条；`mark_read` 对已读/不存在项可能返 `404`；`mark_all_read` / `delete` / `clear_read` 仅作用于当前账号通知状态，不影响原始反馈或任务。
- **偏好与内置通知渠道**：`NotificationPreferenceUpdate` 仅传变更频道（`in_app` / `toast`），禁止显式 `null` 或空补丁；`email` 为只读字段不可写入。外部通知渠道改为内置管理（`notifications.{list,get,probe,update,enable,disable}_admin_channel` 与个人绑定 `list_channels`/`upsert_channel_binding`/`verify_channel_address`/`delete_channel_binding`，已移除动态 `register_admin_channel` / `retire_admin_channel`）。

## 阅读完整反馈线程并明确处理

```python
from yoao import Client, AnnotationFeedbackPatch, AnnotationFeedbackReply

with Client() as client:
    page = client.feedbacks.thread("<root-feedback-uuid>", limit=50)
    # root 单独返回；items 为当前页活跃后代，total 不含 root
    client.feedbacks.reply("<feedback-uuid>", AnnotationFeedbackReply(body="已核对，稍后复查"))
    client.feedbacks.patch("<root-feedback-uuid>", AnnotationFeedbackPatch(status="resolved"))
```

```bash
yoao feedbacks thread "$ROOT_ID" --limit 50 --json
yoao --error-format json feedbacks reply "$FEEDBACK_ID" --body reply.json --json
yoao --error-format json feedbacks patch "$ROOT_ID" --body - --json < patch.json
yoao feedbacks delete "$FEEDBACK_ID" --yes --json
```

- **游标隔离**：线程游标绑定根反馈 ID，勿与普通反馈列表游标混用；已删中间回复的后代仍可能可见，不能据此重建完整树或把 `total` 当直接回复数。
- **回复无幂等键**：仅提交正文与附件（无正文也无附件被拒），网络不确定时先重读线程防重复发言。
- **Patch 与权限陷阱**：`title`/`severity`/`body` 的 `null` 视为不改，`mentions: []` 才清空提及（改正文不传 `mentions` 自动清理失效偏移）。质检员改状态与作者改内容权限不同，**混入内容字段（即使 `null`）会被拒**。
- **软删除**：`delete` 返回空 204；删回复不递归删后代；删根项可能导致线程不可读。

## 保存编排与复制到目标项目

| 范围 | 创建归属约束 | 默认编排 |
| --- | --- | --- |
| `private` | 须提供 `project_id`（禁传 `organization_id`） | 可设为项目默认 |
| `organization` | 须提供 `organization_id`（禁传 `project_id`） | 不可设为默认 |
| `public` | 不传项目与组织 ID（需超管） | 不可设为默认 |

```bash
yoao pipelines list --scope private --project "$PROJECT_ID" --json
yoao pipelines apply --project "$PROJECT_ID" --body apply.json --yes --json
```

- `list` 返回完整数组无分页；更新迁移范围时须显式传 `null` 清除旧归属。修改项目已有私有编排的默认状态应直接调用更新接口（`PUT /api/v1/project-pipelines/{id}` 传 `is_default`）就地更新，不要重复调用 `apply`。
- `apply` 仅将共享模板复制为目标项目私有编排并校验引用 backend 已启用，**不执行推理、不建 Job**。保存校验结构、复制校验启用、执行校验能力与任务状态三者分离（无独立 dry-run API）。

## 显式范围与幂等提交预标注

```python
from yoao import Client, PipelineStage, PreannotateRequest

request = PreannotateRequest(
    task_ids=["<eligible-task-uuid>"],
    output_mode="box",
    pipeline_stages=[PipelineStage(stage=7, ml_backend_id="<enabled-backend-uuid>", task="detect")],
)
with Client() as client:
    accepted = client.pipelines.preannotate(
        "<project-uuid>", request, idempotency_key="<caller-persisted-key>",
    )
    current = client.jobs.get(accepted.job_id)
```

```bash
yoao --error-format json pipelines preannotate --project "$PROJECT_ID" --body request.json --idempotency-key "$IDEMPOTENCY_KEY" --yes --json
```

- **阶段与范围**：根阶段由 `parent_stage is None` 判定（不要求编号为 0）。`bulk` 仅处理符合条件的待标任务（批次须 `active` 或未派人 `draft`）；`workbench` 要求单个当前任务且不传 `batch_id`。显式任务列表上限 **200 项**。
- **幂等重放**：发送前落盘请求与 `Idempotency-Key`；同键不同请求返冲突，不确定时查原 Job 并复用原键/原请求。HTTP 202 不代表完成，CLI 不隐式等待。
