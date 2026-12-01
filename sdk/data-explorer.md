---
title: Data Explorer 与保存视图
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-01
---

# Data Explorer 与保存视图

Data Explorer 提供按项目 schema 驱动的任务/对象/轨迹查询、保存视图，以及针对明确选中任务的分配与导出（均严格按当前账号可见任务范围过滤）。完整服务端校验规范见[查询与校验契约](/dev/reference/data-manager-query)。

## 按项目 Schema 查询

先取 `schema` 获取动态属性键、合法操作符与默认列（属性键可含点号，勿截断；同一 `and` 组内对象条件具同对象匹配语义，勿展平嵌套）：

```python
from yoao import Client, ProjectTaskQueryRequest, DataManagerEntityQueryRequest

with Client() as client:
    task_schema = client.data_manager.schema("<project-uuid>")
    tasks = client.task_views.query("<project-uuid>", ProjectTaskQueryRequest(
        filter_json={}, columns_json=task_schema.default_columns, limit=20, offset=0,
    ))
    obj_schema = client.data_manager.schema("<project-uuid>", entity_scope="objects")
    objects = client.data_manager.query_objects("<project-uuid>", DataManagerEntityQueryRequest(
        filter_json={}, columns_json=obj_schema.default_columns, limit=20,
    ))
```

```bash
yoao data-manager schema --project "$PROJECT_ID" --entity-scope tasks --json
yoao data-manager summary --project "$PROJECT_ID" --body summary.json --json
yoao task-views query --project "$PROJECT_ID" --body task-query.json --json
yoao data-manager query-objects --project "$PROJECT_ID" --body object-query.json --json
yoao data-manager query-tracks --project "$PROJECT_ID" --body track-query.json --json
```

| 粒度 | 分页方式 | 关键边界 |
| --- | --- | --- |
| `task` | `limit`/`offset`（1–200，无 cursor/ETag） | 显式传 `columns_json` 避免昂贵投影；未请求列可能返回兼容默认值（**非真实 0**） |
| `object` | `limit` + 不透明 `cursor` | 仅取首个排序项；`columns_json` 只做白名单校验不裁剪行字段；改筛选/排序须重置 cursor |
| `track` | `limit` + 不透明 `cursor` | 一行一条逻辑轨迹；详情须传查询返回的 `track_ref`（非业务 `track_id`），返回全部可见成员无分页 |

- **筛选限制**：树深 ≤ 32、节点 ≤ 4096、单 `in` ≤ 200 项；CLI 拒绝 `NaN`/`Infinity`。上述 POST 均为只读，不需要 `--yes`。
- **`summary` / `matches`**：`summary` 统计完整匹配任务集（与分页无关，不支持选择性 `dimensions`）；`matches` 对单任务返回 annotation/prediction/tracker 共用分页窗口的命中摘要（无 raw geometry）。

## 保存与复用视图

```bash
yoao task-views list --project "$PROJECT_ID" --scope tasks --json
yoao task-views create --project "$PROJECT_ID" --body view.json --json
yoao task-views tasks "$VIEW_ID" --project "$PROJECT_ID" --limit 20 --offset 0 --json
yoao task-views copy "$VIEW_ID" --project "$PROJECT_ID" --body '{"visibility":"private"}' --json
yoao task-views delete "$VIEW_ID" --project "$PROJECT_ID" --yes --json
```

- **权限与内置项**：共享视图需项目管理权写入；普通成员复制共享视图须显式传 `{"visibility":"private"}`（`copy` body 必填，即使 `{}`）。内置视图 `id=null`（以 `key` 标识），不能传给 UUID 路由；`task-views tasks` 仅支持已保存的 `task` 粒度视图。
- **更新规则**：省略与 `null` 均表示不改，清空 filter/sort/columns 须传 `{}`/`[]`；`entity_scope` 不可改；项目配置变更后视图可能出现 `invalid_fields` 与 `null` 计数（`null ≠ 0`）。删除仅删配置，不删任务。

## 选中任务分配（Preview → Apply）

```python
from yoao import Client, DataManagerTaskAssignmentRequest, DataManagerTaskAssignmentApplyRequest

with Client() as client:
    draft = DataManagerTaskAssignmentRequest(task_ids=["<task-uuid>"], annotator_id=None)
    preview = client.data_manager.assignment_preview("<project-uuid>", draft)
    result = client.data_manager.assignment_apply("<project-uuid>", DataManagerTaskAssignmentApplyRequest(
        task_ids=draft.task_ids, annotator_id=None, preview_version=preview.preview_version,
    ))
```

```bash
yoao data-manager assignment-preview --project "$PROJECT_ID" --body selection.json --json
yoao --error-format json data-manager assignment-apply --project "$PROJECT_ID" --body apply.json --yes --json
```

- 选 1–200 个任务 UUID（自动排序去重）；`annotator_id` / `reviewer_id` 至少给一个：**省略保留原 override，`null` 清除 override 改为继承批次人员**（并非清空负责人）。
- `apply` 须原样提交选择、目标与 `preview_version`；服务端行锁重算，冲突返 `409`（不自动刷新重试）。已完成/锁定/归档任务按项跳过或失败，HTTP 200 不代表全部修改。

## 仅导出选中任务

```python
from yoao import Client, DataManagerTaskExportRequest

with Client() as client:
    accepted = client.data_manager.export_tasks(
        "<project-uuid>",
        DataManagerTaskExportRequest(task_ids=["<task-uuid>"], targets=["native_json"]),
        idempotency_key="<caller-persisted-key>",
    )
    job = client.jobs.wait(accepted.job_id, timeout=600)
    client.exports.download(job, "./selected-tasks.zip")
```

```bash
yoao data-manager export-tasks --project "$PROJECT_ID" --body export.json --idempotency-key "$IDEMPOTENCY_KEY" --yes --json
```

- 最多 200 个可见任务，绝不回退全项目导出；不可同时传视频 scope；**不支持** VOC、`coco-multicamera`、`nuscenes`、`kitti`、`pointmask`。
- 可选 `Idempotency-Key`（trim 后 1–128 字符，按操作+项目+账号隔离）：同键不同 canonical 请求返 `409`；CLI 返回 HTTP 202 回执即结束，不隐式等待或下载。
