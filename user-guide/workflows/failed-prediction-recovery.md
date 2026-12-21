---
title: AI 任务与失败恢复
audience: [project_admin, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-17
---

# AI 任务与失败恢复

批量预标、单题重试与外部预测导入统一记录在 `/ai-pre/jobs`（项目维度为 `/projects/:id/preannotate/jobs`）；工作台视频追踪记录在 `/ai-pre/jobs?tab=video`（候选审阅仍在视频工作台）；已预标就绪批次在 `/ai-pre/jobs?tab=batches`；跨项目失败预测排查与外部预测导入统一在 `/ai-pre/failures`（项目维度为 `/projects/:id/preannotate/failures`）。进行中的作业也会实时出现在[通知中心](../reference/notifications)中，完整历史排查以队列与历史页为准。列表、详情和重试均实时重校验当前账号权限。

## 状态与数据影响

| 状态 | 处理方式 | 数据影响 |
| --- | --- | --- |
| `pending` | 等待 Worker 领取，或取消 | 尚未写入候选 |
| `running` | 需要中止时取消（在下一条边界协作停止，非强杀） | 已写入候选**保留不回滚** |
| `completed` | 打开详情核对失败数（`?status=failed` 不含此类作业） | 可能含失败项或空结果 |
| `failed` | 修复配置或服务后重试可重试项 | 已成功候选保留 |
| `cancelled` | 保留部分结果，或按来源清理后重跑 | 不自动删除已写入候选 |

## 重试或重新运行 {#重试或重新运行}

- **快照与新作业**：从详情排队重试会生成新的 `prediction_retry` 作业，沿用原模型与参数；原批量作业保留原终态快照不被改写。
- **原输入强一致校验**：图片/视频失败项重试会复用保留的原输入副本或原选中帧证据。若原输入缺失、来源已变更、历史记录无输入证据，或权限/任务资格变更，重试会明确拒绝（不会用当前文件或同名文件顶替），须核对后重新发起批量预标。
- **重试计数与并发保护**：等待原输入或写锁竞争时不消耗重试次数、不重复跑模型、不重复发开始通知；真正的模型失败最多重试 3 次。GPU 调度拒绝会返回错误码与建议等待时间。

<DocsVideo
  src="/media/workflows/jobs-retry-recovery.mp4"
  poster="/media/workflows/jobs-retry-recovery-poster.webp"
  alt="打开 RapidOCR 失败作业详情，重试一条失败项，确认新的重试作业已完成后进入图片工作台查看真实 OCR 候选"
  caption="原失败作业保留为快照；重试生成独立 retry 作业，完成后可直接进入单题审阅候选。"
/>

重新发起批量预标时的三种幂等模式：

- **跳过已预标**：只补尚无预测的题目，适合局部恢复。
- **覆盖**：图片先推理、校验通过后逐题替换旧 AI 预测与已采纳 AI 标注，**人工标注始终保留**；推理失败、原图核验失败或提交前取消均保留旧结果。视频逐帧走独立流程。
- **追加**：在已有预测基础上再写一份，仅用于并行对比结果。按来源批量清理候选见[清理预测](../datasets/prediction-import-export#清理预测)。

## 什么时候应升级给运维 {#什么时候应升级给运维}

出现以下情况请勿反复点重试，整理 Job ID、项目、时间与错误摘要交运维处理：

- 多个项目或多个模型服务同时失败；
- 报错连接失败、认证失败、超时或服务不可用 → [模型服务不可用](/ops/runbooks/ml-backend-down)；
- 作业长期停在 `pending` / `running` 且队列不推进 → [Celery Worker 卡死](/ops/runbooks/celery-worker-stuck)；
- 视频追踪报 GPU 显存不足、分窗或抽帧异常 → [视频帧服务](/ops/runbooks/video-frame-service)。

## 审阅边界

恢复或重跑产生的仍是待审候选，不会自动转为正式标注（见[审阅 AI 候选](../ai/candidate-review)）；视频 AI 追踪采用 Job 级整批审阅，即使取消产生部分结果也需在视频工作台接受或丢弃（见[关键帧传播与 AI](../workbench/video-propagate)）。跨项目诊断见[失败预测排查](../superadmin/failed-predictions)。
