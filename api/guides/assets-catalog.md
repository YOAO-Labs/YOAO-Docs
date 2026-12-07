---
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-07
---

# 素材目录及可移植合同

公开目录、关联与空间素材由 API 在调用方会话内执行 `yoao_assets_v1` 原生能力。`apps/assets-catalog` 保留独立镜像、受限 LOGIN、只读 S3 签名身份与冻结 HTTP 合同供制品验收，不再作为产品后端（产品已移除 `ASSETS_CATALOG_URL`）。

## 公开 REST 与幂等契约

| 路由 | 权限 | 响应 |
| --- | --- | --- |
| `GET /api/v1/datasets` / `/{id}` / `/{id}/items` | 活跃账号，`datasets:read` | 分页列表 / 详情（缺返 `404`）/ 文件与签名 URL |
| `POST /api/v1/datasets` / `PUT /api/v1/datasets/{id}` | 素材库管理员，`datasets:write` | `201` / `200`；支持可选 UUID `Idempotency-Key` |
| `POST /api/v1/datasets/{id}/backfill-dimensions` & `backfill-media` | 数据集写入权 + 生命周期锁 | `202` 持久回执（`job_id`/`operation_id`/`purpose`/`accepted_before`），支持 `Idempotency-Key`；旧 `batch` 参数已弃用 |

- **幂等重放**：创建/更新回显实际 `Idempotency-Key`；同键同请求返回原快照与 UUID，换内容/目标/操作返 `409`；旧键不复建已删数据集。
- **字段规则**：`name` ≤ 255、`data_type` ≤ 30；`PUT` 忽略 `name`/`description` 的 `null`，`axis_convention: null` 显式移除该键；点云 `lidar`/`point_cloud`/`pointcloud` 共享筛选族；重命名不移动对象。
- **分页与 URL 核验**：纯 Keyset 游标分页 `limit` 1–200、`cursor`、可选 `include_total`（按 `created_at DESC, id DESC` 单 SQL 快照返回 `{items, next_cursor, has_more, total}`）。图片/视频 URL 由公开网关向媒体 owner 核验来源身份后签发，来源漂移/核验失败返回 `null`（不回退目录 key）；`thumbnail_path` 不回传。

## 内部协议（`aap-assets-catalog/v1`）

专用 Bearer `POST`（`/v1/catalog/{list,get,items,create,update}`），`actor_id` 仅由网关注入；禁额外字段。信封 `{schema, ok: true, data}` / `{schema, ok: false, error: {code}}`；请求 ≤ 1 MiB、独立响应 ≤ 16 MiB。业务错误码：`invalid_request`、`account_not_active`、`account_busy`、`invalid_account_role`、`catalog_manager_required`、`dataset_missing`、`source_busy`、`operation_conflict`、`reserved_namespace`（网关映射 `401/403/404/409/422`）。

## 关联读取（`aap-assets-associations/v1`）

| 公开 REST | 内部 POST | 权限与边界 |
| --- | --- | --- |
| `GET /api/v1/datasets/{dataset_id}/projects` | `/v1/catalog/dataset-projects` | `datasets:read`（不套项目成员过滤，缺失/无关联返空数组）；任务计数与 `batch_summary` 读 Labeling 投影，不补查负责人/成员/AI 完成量 |
| `GET /api/v1/projects/{project_id}/datasets` | `/v1/catalog/project-datasets` | 项目可见性（无需 `datasets:read`，不可见返 `404`）；`tasks_in_project` 仅计直接 `Task.dataset_item_id` 引用；按关联时间倒序 + UUID 去重 |

原生入口 `yoao_assets_v1.{list_catalog_datasets,get_catalog_dataset,list_catalog_items,create_catalog_dataset,update_catalog_dataset,list_dataset_projects,list_project_datasets}`（冻结 SQL：`0211_dataset_catalog.sql` / `0212_asset_association_reads.*`）。独立制品 LOGIN 由 `infra/docker/assets-grants.sql`（`-v grant_catalog=1`）授予 29 项公开能力；S3 身份仅持 datasets 桶与 `media-cache` 固定前缀的 `GetObject`（`ASSETS_CATALOG_S3_ENDPOINT` 与公开签名 origin 独立配置）。回退迁移前须停止目录写入并保全 `dataset_catalog_operations` 回执。空间素材协议见[场景、位姿与标定](./assets-spatial)。
