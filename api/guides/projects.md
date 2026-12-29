---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 项目

基路径 `/api/v1/projects`。SDK 工作流见[项目、批次与数据运维](/sdk/project-workflows)。

## 查询、创建、配置与删除

| 端点 | 核心契约 |
| --- | --- |
| `GET /projects/query`（及数组兼容 `GET /projects`） | 纯 Keyset 游标分页（`limit` 1–100、`cursor`、`include_total`，返回 `{items, next_cursor, has_more, total}`），支持 `status`/`search`/多选 `type_key` & `data_type`/`member_id`/`project_role`/`created_from..to`（无时区按 UTC）；返回每项 `my_project_role` |
| `POST /projects` | `tool_bindings` 为类别与属性真值（`classes_config`/`attribute_schema` 为兼容视图）；`ml_backend_source_id` 引用全局注册 ID（不复制）；`template_id` 与 `source_project_id` 互斥（`copy_annotation_guide` 仅源项目可用，源变化返 `409`） |
| `PATCH /projects/:id` | 部分更新；改 `guide_assets` 必带 `guide_assets_revision`（见下） |
| `POST /projects/:id/classes/rename` | 原子迁移类别配置（可选 `tool_unit_id`）及项目内全部同名标注；与标注写锁争用返 `409`（勿直接 PATCH 改名导致失联） |
| `GET /projects/:id/class-usage` & `POST .../cleanup-orphans` | `cleanup-orphans` 默认 `dry_run=true`；执行软删孤儿类别标注并剪除 schema 外用户属性（保留 `_` 系统字段，锁忙返 `409`） |
| `DELETE /projects/:id` | 负责人/超管返 `204`，保留原数据集与素材；存在未退役视频执行返 `409 video_execution_not_retired` 并整事务回滚 |
| `GET /projects/:id/readiness` & `/dashboard/{annotator,reviewer}/batches` | 读真实数据/非空批次/有效成员就绪度与分页工作批次（`limit` 1–200）；`GET /dashboard/annotator/projects/:id/onboarding` 返回本人分派与最近审核结论 |

> 模板库 `GET/POST/PATCH/DELETE /project-templates` 与 `POST .../duplicate` 详见[视频、模板与存储运维](/sdk/video-and-templates)。`GET /admin/projects/:id/alias-frequency` 返回历史预测 alias 频次。

## 标注指引图片

```http
POST   /api/v1/projects/:id/guide-assets/upload?file_name=<encoded>   # 原始字节非 multipart，≤5 MiB
GET    /api/v1/projects/:id/guide-assets/content?key=<encoded>        # 项目可见性，200 核验字节 (private, no-store)
DELETE /api/v1/projects/:id/guide-assets?key=<key>                    # 仅解除本项目引用，末引用后台退休
```

- 支持 PNG/JPEG/WebP/GIF/SVG（`file_name` 1–255）；单次认证上传，旧 `upload-init`/`upload-complete`/`sign-url` 合法请求返 `409 guide_asset_authenticated_transfer_required`。
- `PATCH /projects/:id` 显式改 `guide_assets` 必带 `guide_assets_revision`，仅可删减或重排已登记项（禁增 key 或改元数据；冲突 `409 guide_asset_revision_conflict`；缺归属历史图读返 `409 guide_asset_storage_unpinned`）。仅改 `annotation_guide` 正文无需修订。

## 权限解析与成员管理 {#成员管理}

- `GET /projects/:id/access` 返回权威权限对象（`platform_role`/`project_role`/`access_kind`/`membership_id`/`membership_version`/`is_manager`/`capabilities`：`project.read/manage`、`member.read/manage`、`task.read`、`annotation.write`、`review.write`、`export.annotations`、`performance.read`）。
- `GET/POST/DELETE /projects/:id/members`（返回扁平 `role`/`platform_role`/`version`，平台 `viewer` 仅限 `viewer` 成员；删含未完成工作/锁成员返 `409`）。个人版（`YOAO_EDITION=personal`）下项目转移、成员管理、批次分派/审核与项目成员绩效端点统一返 `403 team_edition_required`。
- **角色变更两步 CAS**：`POST .../members/:mid/role/preview`（只读返回阻塞项、快照与一次性 `preview_token`）→ `PATCH .../role`（传 `project_role`/`expected_version`/`preview_token`/`reason` 1–500 字及可选接替人，冲突 `409`）。详见[可见性与权限](../../dev/concepts/visibility-and-permissions.md)与[迁移手册](../../ops/runbooks/project-role-migration.md)。
- `GET /projects/:id/mention-candidates` 按负责人 → 启用超管 → 项目成员去重返回 `@` 候选（仅需项目可见权）。

## Data Manager 查询与任务操作

- **视图与只读查询**：`task-views` CRUD/copy（`entity_scope`: `tasks|objects|tracks`；`project` 视图仅管理者可改）、`POST /tasks/query`（纯 Keyset `cursor` + `limit` + `include_total`，返回 `unresolved_issue_count`/`comment_count` 与 `effective_assignee/reviewer`）、`GET /data-manager/schema`、`POST /data-manager/{objects,tracks}/query`（keyset cursor，无 raw geometry）。过滤树 ≤ 32 层 / 4096 节点 / `in` ≤ 200 项，未知字段返 `422`。
- **选中任务操作**：`assignment-preview` → `assignment-apply`（1–200 任务，`null` 清除任务 override 恢复批次默认，须带 `preview_version`）；`data-manager/tasks/export`（1–200 任务，不支持 VOC/点云场景格式，支持 `Idempotency-Key`）。
- **预标注（`POST /projects/:id/preannotate`）**：支持 `Idempotency-Key`（1–128 字符），均在派发前落库 `async_jobs`（目标推理服务健康检查已过期返 `409 health_stale`）。`execution_scope="bulk"` 限 pending 且未锁任务（显式 `task_ids` ≤ 200）；`execution_scope="workbench"` 限单个任务（允许 pending/in_progress/rejected 与 draft 批次，拒 `batch_id`）。普通图片批量预标同事务冻结清单（每批读 ≤ 100 项）并在写入检查点幂等恢复；逐帧视频用 `source.execution_unit="frame"`（仅单检测阶段），当项目配置 `video_sampling.mode="fps"` 时为每个准入视频按自身帧率冻结 `target_fps` 采样。
- **项目成员绩效**：`GET /projects/:id/performance/{members,members/:uid,members/:uid/events,export}`（负责人/超管，左闭右开 ≤ 90 天，支持 `annotated_images`/`retained_objects`，见[项目成员绩效数据](../../dev/concepts/project-performance.md)）。

## 项目可用模型目录

- `GET /projects/:id/model-catalog`（项目可见，普通成员不见未发布候选）与 `GET /model-catalog`（管理员聚合，纯游标分页 `limit` ≤ 200、`cursor`、`include_total`，`Cache-Control: private, no-store`，不暴露 URL/Token/密钥）。
- 执行提交 `model_id` 与 `model_variants`（`trained:<uuid>`、`project-release`、`project-release:segment`）；受控分割模型仅限整图源阶段（不可省略 `task` 绕过）；`current_releases` 区分检测与分割。
- 显式管线与受控模型提交冻结持久执行快照（≤ 1 MiB；旧无快照单阶段重试 ≤ 8 KiB），失败项重试复用原快照不回退最新发布；带 `mask_objects` 的预测在 PUT 前全量校验，下游未支持原生结果记 `NativeMaskChildOutputUnsupported`。
