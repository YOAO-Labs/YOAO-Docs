---
title: 项目模块
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-26
---

# 项目模块

`Project` 是业务顶层容器，统筹标注 schema、工作台派题策略、AI 服务池与发布模型、成员权限边界与项目级聚合计数。

<ExcalidrawDiagram
  src="/diagrams/dev/concepts/project-module-map.svg"
  alt="Project 模块关系图，区分 API 兼容字段、项目存储真值、成员与数据集关系、命名编排以及 ML 服务池绑定"
  caption="Project 模块全景：实线表示当前归属或调用，虚线表示套用、聚合等读取关系"
/>

## 代码入口

| 位置 | 作用 |
| :--- | :--- |
| `apps/api/app/db/models/{project,project_member,project_pipeline,ml_backend_pool,ml_backend_registry}.py` | Project、成员、编排与 ML 服务池模型 |
| `apps/api/app/schemas/project.py`、`api/v1/{projects,ml_backends,project_pipelines}.py` | 项目、模板与编排 HTTP 路由与 schema |
| `apps/api/app/services/{workspace_configuration,workspace_template_query,inference_pipelines,project_access}.py`、`apps/api/app/modules/workspace/`、`apps/inference/src/yoao_inference/pipeline_*` | Workspace 配置/模板/查询 owner、命名编排 portable manager 与权限解析 |
| `apps/api/app/api/v1/dashboard/`、`apps/web/src/api/projects.ts`、`apps/web/src/pages/Projects/` | 项目聚合统计与前端管理页 |

## 核心数据模型与状态

| 字段 | 含义 |
| :--- | :--- |
| `display_id` / `name` / `organization_id` / `owner_id` | 可读 ID、名称、可空组织归属与项目负责人 |
| `type_key` / `type_label` / `data_type` | 任务类型与媒体类型（如 `image-det` / `image`） |
| `status` | `in_progress` / `completed` / `pending_review` / `archived`（**`archived` 阻断在线学习新增写操作**） |
| `tool_bindings` | **唯一存储真值**：`{ tool_unit_id: { enabled, classes, attribute_schema, keypoint_schema? } }`；旧扁平 `classes`/`classes_config`/`attribute_schema` 仅为响应派生投影 |
| `sampling` / `maximum_annotations` / `show_overlap_first` / `task_lock_ttl_seconds` | 派题策略（`sequence`/`uniform`/`uncertainty`）、重叠标注上限与锁 TTL |
| `scene_mode` / `prefer_same_scene_continuation` / `scene_continuation_window_min` | 仅 image/lidar 且绑定 `has_scenes=true` 数据集可开启（已建 task 后不可切换）；连续派题默认 OFF / `30` 分钟（`1~480`） |
| `ai_enabled` / `ai_interactive_enabled` / `ml_backend_pool_id` / `box_threshold` / `text_threshold` | AI 开关、主服务池（API 暂兼容投影 `ml_backend_id`）、默认阈值；`model_version` 仅为展示提示 |
| `preannotate_pipeline` | 旧内嵌编排兜底；主路径为支持 `private`/`organization`/`public` 的命名 `ProjectPipeline`（见[多阶段预标注](./prediction-pipeline#多阶段预标注pipeline_stages路径-b)） |
| `annotation_guide` / `guide_assets` / `guide_assets_revision` | 指引正文与素材清单；保活与读取归 `ProjectGuideAsset`/`GuideAssetUpload`，显式删减/重排须带 `guide_assets_revision`（详见[项目 API](../../api/guides/projects#标注指引图片)） |
| `total_tasks` / `completed_tasks` / `review_tasks` / `in_progress_tasks` / `due_date` | 由 Labeling 维护的项目级聚合统计与截止日 |

## 核心配置面

- **标注 Schema（`tool_bindings`）**：工具单位枚举 `bbox`/`polyline`/`region`/`lidar_box_3d`/`rotated_bbox`/`keypoint`/`point_mask_3d`（交互 AI 非几何单位，归 `region`/`bbox`）；不同 unit 同名类强隔离（[ADR-0026](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0026-tool-unit-class-and-attribute-binding.md)）。六项项目/模板配置命令经 `services/workspace_configuration.py` 委托 `apps/api/app/modules/workspace/`（[ADR-0136](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0136-workspace-configuration-command-owner.md)）。
- **AI 服务池与自训发布**：项目在「ML 模型」页管理全局服务池的启用清单与主池（registry 删除由 `application/ml_registry_deletion.py` 同事务清 `ml_backend_pool_id`）；图片项目在线学习工作台（`/projects/:id/learning`）通过 `GET/PUT/DELETE /projects/{id}/model-selection` 维护按任务隔离的 `ProjectModelSelection`，预标注选择 `project-release` 时冻结为 `trained:{version_id}`（见[在线学习与训练体系](./training-datasets)）。
- **克隆与模板继承**：`POST /api/v1/projects` 支持互斥参数 `source_project_id` 或 `template_id`，由 `resolve_project_kind` 推导并断言 `type_key`/`data_type` 一致；`copy_annotation_guide=True`（仅限克隆）复用 `guide_assets` 引用；任务、标注、数据集关联、成员与批次不复制。模板库由 `/api/v1/project-templates` 管理。
- **成员与两层权限**：平台角色 `users.role`（`super_admin`/`project_admin`/`employee`/`viewer`）与项目角色 `ProjectMember.role`（`annotator`/`reviewer`/`viewer`）分离，由 `services/project_access.py::resolve_project_access`（值模型位于 `yoao_server_core.workspace.access`）统一解析，无成员关系拒绝访问（不回退历史全局角色）；角色变更走预检 + CAS 交接（见[可见性与权限](./visibility-and-permissions#成员角色变更与交接)）。
- **Project ↔ Dataset 与生命周期**：`ProjectDataset` 关联校验媒体/场景兼容性与归档/创建者权限，样本数 `<= task_create_sync_threshold` 同步分块建题，否则创 `AsyncJob(kind=create_tasks)`；数据集工作台组合筛选可在创建训练版本时冻结至 `TrainingDatasetVersion.snapshot`。项目删除走 `application/project_deletion.py`（检查学习引用保护，保留原始素材与全局 ML 后端）；孤儿任务清理走 `application/project_task_cleanup.py`。
- **读取边界**：项目普通读取、成员与访问上下文在 API 同一请求事务内组合返回，统一经 `services/project_access.py` 校验最新权限。

## 项目格式与市场家族

`mask_formats/catalog.py` 注册具体目标，`dynamic_registry.py` 聚合市场家族。项目仍按模态、方向和导入用途获取具体描述符。多选导出保留各目标的选项和损失预检，视频原生交换与视频轨迹展开分别使用 `native_json` 和 `video_json`。新增变体时检查家族启停、跨模态过滤及训练依赖保护，参见[格式发现与家族管理](/api/guides/export#格式发现与家族管理)。

## 常见修改落点与联动点

| 改动目标 | 入口文件 |
| :--- | :--- |
| 项目配置 / 模板 | `db/models/project.py`、`schemas/project.py`、`apps/api/app/modules/workspace/`、`api/v1/projects.py` |
| 项目权限 | `yoao_server_core.workspace.access`、`services/project_access.py`、`deps.py` |
| 派题与 Scene 连续派题 | `services/project_kind.py`、`services/scheduler.py` |
| 命名预标编排 | `yoao_inference/pipeline_*`、`services/inference_pipelines.py`、`api/v1/project_pipelines.py` |
| 项目统计 | `api/v1/dashboard/`、Labeling counter 回写 |

改动后同步核对：OpenAPI snapshot、`apps/web/src/api/projects.ts`、项目设置页与 Dashboard 组件。
