---
title: Data Manager 查询与聚合
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-07
---

# Data Manager 查询与聚合

Data Manager 提供项目级只读 read model，支持 `task`、`object` 与 `logical track` 三种 grain。查询、保存视图计数、facet、详情与定位均从同一 visible-task scope 派生（项目负责人/超管见全项目，其他成员仅见批次权限允许任务）；任务写操作走独立命令入口。前端交互与 URL 规则见[筛选状态与结果范围](./filtering.md)。

## 端点

| 端点                                                               | 用途                                                                        |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `GET /projects/{id}/data-manager/schema?entity_scope=...`          | 返回当前 grain 可用字段、操作符、列、排序、指标与 `available_entity_scopes` |
| `POST /projects/{id}/tasks/query`                                  | task grain 过滤、排序与 keyset cursor 分页                                  |
| `POST /projects/{id}/data-manager/summary`                         | 同过滤范围项目聚合（不受分页影响）                                          |
| `POST /projects/{id}/tasks/{task_id}/data-manager/matches`         | 命中的 annotation / prediction shape / tracker job 摘要（不含 raw geometry）|
| `POST /projects/{id}/data-manager/objects/query`                   | active annotation grain 过滤、facet、排序与 keyset 分页                     |
| `GET /projects/{id}/data-manager/objects/{annotation_id}/detail`   | 对象来源、属性、溯源、反馈与定位（不含 raw geometry）                       |
| `GET /projects/{id}/data-manager/objects/{annotation_id}/location` | 仅返回工作台定位                                                            |
| `POST /projects/{id}/data-manager/tracks/query`                    | compact annotation / Scene logical track 聚合与 keyset 分页                 |
| `GET /projects/{id}/data-manager/tracks/{track_ref}/detail`        | 轨迹摘要、可见成员与逐帧定位                                                |
| `/projects/{id}/task-views`                                        | 保存与共享 filter/sort/columns 配置                                         |

`schema` 是前端字段与操作符唯一真值，由 `data_type × scene_mode × tool_bindings × attribute_schema` 驱动（`type_key` 仅作 preset）。

## 选定任务分派边界

`POST /projects/{id}/data-manager/tasks/assignment-preview` 与 `assignment-apply` 路由到 `services/labeling_assignment.py::LabelingTaskAssignmentService`（保留公开 `DataManagerTaskAssignment*` schema，不经 read model 写 Task）：

- 单次上限 200 UUID（去重排序）；字段缺失表示保留，显式 `null` 清除任务覆盖并恢复批次默认（未分批恢复未指派）。
- 确认阶段按「项目管理围栏 → `BatchService.lock_and_validate_assignment_targets` → 批次→任务锁定刷新 → 对比预览摘要」执行；状态/锁定/分派变化返回 `data_manager_assignment_preview_stale`。
- 最终编辑校验调用 `TaskLockService.assert_final_write_available(allow_own=False)`（含本人编辑锁在内的冲突记 `task_locked` 逐项失败）。仅审核态允许指定非空审核员；显式变更审核员重置领取时间；同事务记审计并保留部分成功/跳过/失败结果。

## Filter DSL

过滤树由 rule / group 嵌套组成（`op: "and" | "or"`）；动态属性路径为 `annotation.attribute.<tool_unit_id>.<attribute_key>` 与 `annotation.attribute_origin.<tool_unit_id>.<attribute_key>`（只分离首个 `tool_unit_id`，`attribute_key` 可含点号；仅允许项目启用工具 schema 内字段，禁止任意 JSONB key 或 raw SQL）。

- **同对象语义**：task grain 内同一 `AND` group 的 annotation rule 编译为单个 correlated `EXISTS`（确保由同一 active、非 cancelled 标注满足，避免跨对象误命中）。
- **结构配额**：编译前校验最多 32 层、4,096 节点（根计第 1 层/第 1 节点），`in` 最多 200 项；非法结构/类型返回 `422`。存量超限视图标记 `invalid_fields: ["__filter__"]`，不静默删条件。

## Grain、分页与轨迹标识

- **task**：一行一任务，使用版本化不透明 keyset cursor（`cursor`、`limit` 1–200、`include_total`，绑定排序指纹与 `id` tie-breaker；改筛选/排序须重置 cursor）；summary 聚合「匹配任务中的全部对象」。
- **object**：一行一 active、非 cancelled、非 compact-track 标注，使用版本化不透明 keyset cursor（绑定 sort/direction/值/tie-breaker；改筛选/排序须回首页）。
- **track**：普通视频以 compact track annotation 为实体（`track_ref` 绑 annotation UUID）；Scene 图片/点云按 `(project_id, track_id)` 聚合（`track_ref` 为 URL-safe 编码 `track_id`）。
- **`Annotation.track_id` 权威列**：compact video 同时双写 `geometry.track_id`（创建、接受 prediction、导入、tracker 接受、拆分、合并均须双写）。详情始终重连 visible-task scope，隐藏批次成员不入统计或定位。

## 聚合口径与匹配见证集

- **summary**：返回 `scope.{visible,matched}_task_total`、任务状态分布、active annotation 分布、single-frame/tracked/distinct track 计数、AI 检测/低置信/追踪待审、当前待审模型版本与置信度桶、未解决问题（兼容名 `unresolved_feedback`）、属性 `eligible/present/missing`（同时套用 `applies_to` 与 `visible_if`）及模态摘要。
- **AI 检测待审**：按 shape 计算 `全部 shape - rejected_shape_indexes - active annotation 已接受 (parent_prediction_id, attributes._shape_index)`（不可用 `Task.total_predictions`）。低置信待审阈值 `< 0.5`（读 shape `score`/`confidence`，缺失按 `0`）。追踪待审仅计非空 `staged_result.results` 且状态为 `pending_review`/`partially_reviewed`/可审阅 `cancelled` 的 job（非特权用户加 `created_by` 限制）。
- **Matches 抽屉**：`OR` 仅贡献成立分支（单布尔数组列返回，防触发 PG 列数上限）；同 `AND` 内直接 annotation 条件共享见证对象；空分组 `rules: []` 恒真。固定按 `annotation` → `prediction shape` → `tracker job` 共用 `cursor`/`limit` 分页窗口。

## Saved View 与 URL

- `project_task_views.entity_scope` 为 `tasks | objects | tracks`（私有/共享唯一键均含 scope）；不兼容字段返回 `invalid_fields` 不静默改写；共享视图写操作须项目管理权。
- URL 保留 `section/lens/view/q/filter/sort/columns/selected/layout/selected_tasks`（`filter`/`sort`/`columns` 用 `{v: 1, value}` envelope）；前端编辑保分组结构，绝不展平 `AND`/`OR`。

## 查询成本与索引

显式 `columns_json` 裁剪高成本投影；facet 查询数固定，无逐行 N+1。active annotation 热路径 partial index：

- `(project_id, updated_at, id)` — 对象默认排序
- `(project_id, class_name, id)` — 类别筛选与 facet
- `(project_id, source, id)` — 来源筛选与 facet
- `(project_id, tool_unit_id, annotation_type, id)` — 工具与几何筛选
- `(project_id, track_id, task_id)` — logical track 聚合

100 万行基准脚本 `scripts/benchmark_data_manager_entities.sql`（优化后对象首页 `67.954 → 0.088 ms`、类别/来源聚合 `68.023 → 29.638 ms`、Scene track 首页 `81.149 → 1.763 ms`）。生产大表低峰期先 `CREATE INDEX CONCURRENTLY` 再跑迁移。
