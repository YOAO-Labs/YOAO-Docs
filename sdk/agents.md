---
title: Agent 接入与操作
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-29
---

# Agent 接入与操作

Agent 通过 `yoao-sdk` 或 `yoao` CLI 复用当前账号凭据与服务端授权完成离线发现、读取、预检与显式提交。REST 清单当前已覆盖 **600** 项公开接口（**15** 项执行器内部训练协议显式排除，平台基线 `0.26.2`，另有部分超管部署/存储治理端点标记 `uncovered`）。

## 离线能力与 Schema 发现

无需凭据或联网，直接从 wheel 内置目录查询操作参数、请求 schema 与约束：

```bash
yoao capabilities --status covered --limit 20 --offset 0 --json
yoao capabilities --tag training-runs --json
yoao describe training_runs.create --json      # 规范 SDK 名
yoao describe learning.runs.create --json      # CLI 点分路径别名
```

```python
from yoao import list_capabilities, describe_operation
from importlib.resources import files

page = list_capabilities(status="covered", limit=20, offset=0)
op = describe_operation("training_runs.create")
agent_guide_en = files("yoao").joinpath("AGENT_GUIDE.md").read_text(encoding="utf-8")
```

- **覆盖分类**：`covered`（已实现）、`excluded`（执行器内部训练协议等显式排除）、`uncovered`（API 已存在但未接入）。目录不替代服务端实时授权，也不证明执行器在线，不会把 Python callback 或不透明 `**kwargs` 伪装成可自动执行的 JSON 工具。
- **操作语义**：同为 `POST` 的接口可能是只读分析、异步排队或同步部分写入；某些训练列表 `GET` 会协调失联状态——须以 `describe` 元数据为准，勿仅按 HTTP 方法推断无副作用。

## 可核对执行契约

1. **先 `describe` 再调用**：核对参数 schema、限制、幂等与确认要求。
2. **先预检再带回摘要**：创建冻结数据/训练实验须带回 `preflight_digest`；参数搜索/主动学习须带回 `preview_digest`（即使共享模型允许省略）。`configuration` 与旧 `parameters` 互斥。
3. **身份不可混用**：训练请求的 `dataset_id` 是**冻结版本 UUID**，不是上传数据集或任务版本流 ID。策略、配方、发布各自维护独立 revision/generation。
4. **持久保存请求与幂等键**：发送前落盘完整请求与稳定 `request_id` / `Idempotency-Key`；网络结果不确定时**复用原请求与原键重放**，禁止生成新 ID 重试（即使响应带 `retry-after`）。
5. **显式轮询与终止态判断**：`202` 仅表示受理，`cancelling` / `lost` 不代表 GPU 已释放；超时保留资源 ID，不隐式取消、恢复或重建。

## 机器输入与结构化错误

```bash
yoao --error-format json learning runs preflight --project "$PROJECT_ID" --body run-draft.json --json
yoao --error-format json learning runs create --project "$PROJECT_ID" --body - --json < run-request.json
```

- `--body -` 从 stdin 读取 UTF-8 JSON 对象（与文件同校验）；根选项 `--error-format json` **必须放在子命令前**，将失败以结构化 JSON 写入 stderr（不污染 stdout，不改退出码约定，关闭进度条）。
- 字段错误仅含脱敏位置与类型，不回显输入或凭据；服务端无错误码时保持未知。Job 失败或超时保留 `job_id` 与 `job_status`，不含原始 payload。
- 破坏性/受保护写操作在 JSON 模式须显式传 `--yes`（不绕过权限、预算或 `409` 冲突保护）。

## 控制返回量与导出边界

- 所有 HTTP 分页列表统一使用纯 Keyset 游标分页（`limit`/`cursor`/`include_total` → `{items, next_cursor, has_more, total}`，改筛选或排序须重置游标，不再支持 `offset`/`page`/`page_size`）；不需要冻结清单时传 `include_manifest=False`。日志不能同时传 `after` 与 `before`，切换 attempt 后须重置游标。
- 视频范围与点云选项通过 `ExportRequestBody` JSON body 发送；VOC 为同步 ZIP，须走专用 `download_voc` / CLI 同步路径（无 Job ID）。流式下载校验摘要/大小后原子替换目标，失败保留原文件。

各业务域细则见[Python SDK 参考](./python-client) · [CLI 参考](./cli) · [Data Explorer](./data-explorer) · [通知、反馈与预标注](./workflows) · [项目与数据运维](./project-workflows) · [账户与运维](./account-and-operations) · [质量处理](./annotation-quality) · [任务工作流](./task-workflows) · [公开事件流](./streams)。
