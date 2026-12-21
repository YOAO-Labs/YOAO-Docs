---
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-17
---

# 素材目录与关联

公开目录、关联与空间素材由 API 在请求事务内处理，对应服务入口位于 `apps/api/app/services/assets_catalog.py`。

## 公开 REST 与幂等契约

| 路由 | 权限 | 响应 |
| --- | --- | --- |
| `GET /api/v1/datasets` / `/{id}` / `/{id}/items` | 活跃账号，`datasets:read` | 分页列表 / 详情（缺返 `404`）/ 文件与签名 URL |
| `POST /api/v1/datasets` / `PUT /api/v1/datasets/{id}` | 素材库管理员，`datasets:write` | `201` / `200`；支持可选 UUID `Idempotency-Key` |
| `POST /api/v1/datasets/{id}/backfill-dimensions` & `backfill-media` | 数据集写入权 + 生命周期锁 | `202` 持久回执（`job_id`/`operation_id`/`purpose`/`accepted_before`），支持 `Idempotency-Key`；旧 `batch` 参数已弃用 |
| `GET /api/v1/datasets/{id}/backfill-media/{job_id}` | 提交人且保有数据集管理权 | 查询该次媒体元数据补生成任务状态（`pending`/`running`/`ready`/`failed`/`canceled`）与脱敏 `error_code` |

- **幂等重放**：创建/更新回显实际 `Idempotency-Key`；同键同请求返回原快照与 UUID，换内容/目标/操作返 `409`；旧键不复建已删数据集。
- **字段规则**：`name` ≤ 255、`data_type` ≤ 30；`PUT` 忽略 `name`/`description` 的 `null`，`axis_convention: null` 显式移除该键；点云 `lidar`/`point_cloud`/`pointcloud` 共享筛选族；重命名不移动对象。
- **分页与 URL 核验**：纯 Keyset 游标分页 `limit` 1–200、`cursor`、可选 `include_total`（按 `created_at DESC, id DESC` 单 SQL 快照返回 `{items, next_cursor, has_more, total}`）。图片/视频 URL 由公开网关向媒体 owner 核验来源身份后签发，来源漂移/核验失败返回 `null`（不回退目录 key）；`thumbnail_path` 不回传。

## 关联读取

| 公开 REST | 权限与边界 |
| --- | --- |
| `GET /api/v1/datasets/{dataset_id}/projects` | `datasets:read`（不套项目成员过滤，缺失或无关联返空数组）；任务计数与 `batch_summary` 读项目汇总投影，不补查负责人、成员或 AI 完成量 |
| `GET /api/v1/projects/{project_id}/datasets` | 项目可见性（无需 `datasets:read`，不可见返 `404`）；`tasks_in_project` 仅计直接 `Task.dataset_item_id` 引用；按关联时间倒序并按 UUID 去重 |

空间素材契约见[场景、位姿与标定](./assets-spatial)。
