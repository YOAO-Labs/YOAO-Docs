---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-09-05
---

# 视频 AI 追踪架构

视频 AI 追踪是独立于图片批量预标的「人在环」链路：worker 分窗推理并将候选暂存于 `VideoTrackerJob.staged_result`（不混入 `Prediction` 或 `task.total_predictions`），人工按目标与帧窗口决策后才写入 `Annotation(source="ai_tracker")`。

关联文档：[视频后端帧服务](../reference/video-frame-service#tracker-job) · [Video Tracker Jobs API](/api/guides/video-tracker-jobs) · [Inference Protocol v2](/plugins/protocols/inference-v2#22-interactive-predict单图或短交互) · [WS 协议](../reference/ws-protocol#6-wsvideo-tracker-jobsjob_id) · [视频帧服务 Runbook](/ops/runbooks/video-frame-service)。

## 端到端流程与入口

<ExcalidrawDiagram
  src="/diagrams/shared/video/video-tracker-human-loop.svg"
  alt="视频 AI 追踪从单轨、多轨、无源发现或人工纠错入口，经能力路由和固定实例执行分窗推理，把候选暂存后通过预览、局部决定、版本复核与整批兼容入口进入已接受或已丢弃状态"
  caption="视频追踪的运行事件、持久化候选与人工决策闭环"
/>

- **API 入口**：`POST /tasks/{id}/video/tracks/{aid}:propagate`（单轨延展）与 `POST /tasks/{id}/video:track`（单源 `source_annotation_id` / 多选批量 `source_annotation_ids[]` / 无源检测 `target_class_name`）；决策走 `POST /video-tracker-jobs/{job_id}/decisions`（保留整批 `accept`/`discard` 兼容入口）。
- **执行与派发**：`VideoTrackerJobDispatcher` 经 Celery `gpu` 队列派发至 `workers/video_tracker.py` → `services/video_tracking/{runner,adapters}.py`。
- **能力路由**：筛选项目已启用且 `connected` 且 `supported_trackers` 含全部所需能力的实例（主后端优先，无候选返 `422`；组合模型要求**同一**实例同时声明 `sam3_video` 与 `sam3_video_interactive`）。`off`/`observe` 走池 legacy 实例，`enforce` 由 `MLBackendRouter` 选实例并全程持有固定 route lease 与 heartbeat（heartbeat 失败中止后续窗口并置 job 失败；`mock_bbox` 仅开发兜底）。
- **布局边界**：`video-tracker` 与 `ai-task` 为独立 Dockview panel，隐藏面板不取消后台 job 或清空种子草稿。

## 三类追踪模式与分窗不变量

- **种子驱动（`sam2_video` / `sam3_video_interactive`）**：消费源轨迹几何或 `prompt.seeds[]`（归一化点 `[0,1]` + `1` 正/`0` 负或框）；backend memory 窗内跨帧传播，`instance_id` 沿用 `obj_id`。
- **文本自动发现（`sam3_video` multiplex）**：`text` 必填；各窗独立检测，后续窗附上一窗最后有效 bbox 作正框提示，平台在窗边界按 bbox IoU 关联映射全局 `instance_id`。
- **发现追踪组合（`sam3_video_combo`）**：runner 侧两趟串行编排——先用 `sam3_video` 跑小窗（`COMBO_DISCOVERY_WINDOW_FRAMES`）仅取种子帧铸种，再跑 `sam3_video_interactive` PVS 追踪（两趟间可卸载/重载降显存峰值）。
- **分窗不变量**：SAM3 用 `VIDEO_TRACKER_SAM3_WINDOW_SIZE_FRAMES`，其余用 `VIDEO_TRACKER_WINDOW_SIZE_FRAMES`。`from_frame`/`to_frame` 恒为绝对源帧；`tracker_context_mode=session` 在 span 内复用 session token（超 `max_context_frames` 在边界用几何续种；token 丢失返 `tracker_context_lost` 整次失败不静默降级）；模型逐源帧推理，接受时按 `grid_step` 过滤。

## 暂存状态机、体积护栏与局部决策

```text
queued -> running -> pending_review -> partially_reviewed -> accepted | discarded
                  -> failed              ^          |
                  -> cancelled ----------+----------+  # 已有部分结果时可审
```

- **内容寻址与体积上限**：inline tracker RLE 落库前转为内容寻址引用——单 Mask `≤4096×4096` / `1,000,000` runs / `4 MiB`；单 Annotation geometry `≤8 MiB`；整个 `staged_result ≤64 MiB`（超限以 `tracker_candidate_too_large` 失败且 `staged_result=NULL`）。
- **并发与人工帧保护（`POST .../decisions`）**：客户端回传 `job.revision` 与源 `annotation.version`；落库锁 job/task/segment/源 annotation 复核状态与锁（旧 revision/源变更返 `409`）。人工关键帧默认返 `manual_keyframe_protected`，仅显式 `override_manual=true` 允许覆盖并在 `VIDEO_TRACKER_JOB_DECISION` 审计记 before/after digest。
- **人工 Mask 纠错（`job_kind="correction"`）**：先条件写入 `source="manual"` 关键帧再建 correction job（数据库 partial unique lease 限同 `task + track` 仅一活跃 correction）；双向传播拆为 backward/forward 单窗且丢弃 seed frame 预测；仅支持局部 decision（整批 accept/discard 拒绝）；取消清候选并保留人工帧；无人处理候选 `24h` 后自动转为 `discarded` 释放 GC 引用。
- **落库归属与前端恢复**：`_partition_results_by_instance()` 按 `primary=true` 或最小 `instance_id` 分主/额外实例，按 `source_map` 决定回填源轨迹或新建 `ai_tracker` 轨迹（多源任一源变更整次返 `409`；polygon `<3` 顶点转 `outside`）。前端 `TrackerJobStore` 按当前任务 scope 隔离恢复 `/tracker-jobs/{reviewable,active}`，以服务端 job + preview 为唯一真值；Mask QC 对比经 `mask_review_scopes` 做区域级 XOR 应用。

## 排障顺序与独立边界

排障依次核查：`job.status/error_message/staged_result` → 项目启用与能力快照 → GPU worker `gpu` 队列与窗口环境变量 → backend `/health` `video_pool` → 区分 PVS 续种 vs multiplex 边界 IoU 关联。

> 跨片段轨迹质检（`VideoTrackQualityRun`，`media` 队列）独立于 `VideoTrackerJob`，由 `services/video_track_quality.py::execute_run` 持有且无视频质检取消合同。
