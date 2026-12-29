---
audience: [dev, project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-21
---

# 内容核验与严格原件读取

基路径 `/api/v1`。服务端先按可信文件分类施加单文件预算（标定 4 MiB / 图像 64 MiB / 点云 512 MiB / 视频 5 GiB），读完整字节、校验 SHA-256（按模态校验图像/视频/点云/标定结构）再从请求内临时快照响应，读取前后均重检账号、API Key、权限与绑定（原路径被覆写不影响在途快照）。

## 目录观测条目核验与读取

| 端点 | 权限与约束 |
| --- | --- |
| `POST /dataset-scans/{run_id}/entries/{path_digest}/verify` | 来源管理权 + `datasets:write`；返 `sha256/size_bytes/media_type/width/height`（按 EXIF 逻辑方向），不建样本（登记走[逐条登记](./dataset-sources#逐条登记原地图片)） |
| `GET /dataset-scans/{run_id}/entries/{path_digest}/content?sha256=...` | 来源管理权 + `datasets:read`；严格按已存摘要读 |

- 服务器目录首次核验要求扫描与处理请求的 API 节点在同内核主机且完成当前 `node_id=api` 的 `read` 探测（跨主机返 `initial_verification_node_mismatch`）；建立 SHA 后其他已探测 API 节点可读同内容。Agent 位置由站点远程执行并中继，中心无需挂载。

## 认证通用原件下载

读取托管原件完整二进制（不解码，不放原生 `<img>`/`<video>`，客户端认证拉取；业务 DTO 返回 `file_url=null` + `original_identity_path`）：

| 资源 | 身份路径（GET，不碰对象存储） | 下载路径（GET，必带 `content_id` + 64 位小写 `sha256`） | 权限 |
| --- | --- | --- | --- |
| Task 主原件 | `/files/tasks/{task_id}/original-identity` | `/files/tasks/{task_id}/original` | `tasks:read` + Task 可见性 |
| 相机原件 | `/files/tasks/{task_id}/links/{link_id}/original-identity` | `/files/tasks/{task_id}/links/{link_id}/original` | `tasks:read` + Task 可见 + 精确 `camera_` 链接 |
| DatasetItem | `/datasets/{dataset_id}/items/{item_id}/original-identity` | `/datasets/{dataset_id}/items/{item_id}/original` | `datasets:read` + Dataset 管理权 |

- 响应 `application/octet-stream`、`no-store`、`nosniff`、强 ETag 与 `X-Content-SHA256`；拒 Range（`416`）、HEAD（`405`）与 304。上限 **512 MiB**（超限 `413`）、每进程 2 暂存槽（满返 `429`）、复制/发送各 120s 合作期限。支持托管原件与已登记原地引用非图像原件（3D 点云主原件与多模态关联相机图按已验证原件绑定读取；引用图像主任务走严格图片读取端点 `/files/tasks/{task_id}/content`，未登记或不支持形态返 `409 reference_requires_verified_content`）。已发布封存迁移映射时按目标 VersionId/ETag 读取（见[迁移映射运维](/ops/deploy/storage-migration-inventory#发布托管原件读取映射)）。

### 单请求读取托管任务原图

`GET /files/tasks/{task_id}/original-image` 需要 `tasks:read` 和任务可见权限。工作台第一次打开托管图片时可以直接调用此接口。服务端确定当前原件、读取全部字节并核验 SHA-256，在交付前重新核对权限与绑定。成功时返回 `200 application/octet-stream`，由客户端解码。

| 响应头 | 含义 |
| --- | --- |
| `X-Original-Content-Id` | 本次读取的原件 UUID |
| `X-Original-Owner-Kind` | 数据集资产 `dataset_asset` 或任务自有原件 `task_original` |
| `X-Content-SHA256` | 已核验字节的 64 位小写 SHA-256 |
| `Content-Length` | 完整原件的字节数 |

客户端已有缓存时，可调用 `/files/tasks/{task_id}/original-identity` 确认当前权限和内容身份后复用。单请求接口沿用完整下载的 512 MiB 上限，超限返回 `413`，Range 请求返回 `416`。对其他媒体类型返回 `415 original_image_requires_image`，引用任务沿用引用内容读取接口。

## 视频原件准备与范围读取

带 80 字节 IMKH 头的 MPEG-PS 录像可使用兼容播放副本。若 `GET /tasks/{tid}/video/manifest` 返回 `playback`，工作台在任务播放准备请求中额外传入 `playback_generation_id = playback.generation_id`。请求的 `content_id` 与 `sha256` 仍须匹配原件。服务端核验任务权限、当前生成代次及 H.264 副本完整性，代次变化时返回 `409`。读取副本时以 `playback.sha256` 和 `playback.size_bytes` 校验响应。省略该参数仍读取原件。

为 `<video src>` 提供同源受控范围读取（视频 DTO `video_url`/`fallback_video_url` 为空）：

| 端点 | 行为 |
| --- | --- |
| `POST /files/tasks/{tid}/original-playback` & `/datasets/{did}/items/{iid}/original-playback` | Bearer + `{content_id, sha256, session_id}` → 返 `{lease_id, media_path, expires_at}` 并设 host-only `HttpOnly; SameSite=Strict` `yoao_video_lease` Cookie（Path 限定 `media_path`，最长 300s） |
| `GET / HEAD /media/original-playback/{lease_id}` | 凭路径 Cookie 读取，每次重检原凭据/关系/Gate；支持完整 `200` 与单段 `206`（`If-Range` 仅精确匹配 `"sha256:<SHA>"`；畸形 `400`、越界 `416`） |
| `DELETE .../original-playback/{lease_id}` | Bearer + `{"session_id":...}` 释放租约（可加 `Prefer: ignore-missing` 幂等返 `204`） |

- **单 API 进程预算与引用视频支持**：同时覆盖托管视频与已登记原地引用视频（引用视频同样核验内容身份与权限并支持 `200`/`206` Range 读取）；每进程 ≤ **2 个 stage**（单 5 GiB / 总 10 GiB）、≤ 8 活动响应、每 stage ≤ 32 租约（满 `429 Retry-After: 1`）；租约 300s、stage 最迟 3600s 退休；跨实例/重启/过期返 `410 video_playback_expired` 需重新 Bearer 准备。原件读取端点在等待并发任务锁时使用有界 `FOR SHARE`（3s `lock_timeout`），避免任务加锁/解锁与视频首播准备碰撞产生瞬时 `409 content_busy`。

## 图片任务

`GET /files/tasks/{task_id}/content-identity` 与 `GET /files/tasks/{task_id}/content?sha256=...`（`tasks:read` + 项目/批次/分派可见性；已弃用 `/file-url` 返 `409 original_requires_authenticated_download`）。

- **预算**：每图 ≤ **64 MiB**、**3,200 万像素**、响应 30s（读/解码 10s、等 15s）；每 API 进程托管与引用快照各 4 槽（合计 8 份 / 512 MiB，满 `429`）。仅 Agent 图片支持单段 Range / `If-Range`（须先完整核验），非 Agent 拒 Range。
- **典型错误码**：`409`（`scan_incomplete`/`content_unverified`/`api_read_not_verified`/`source_changed`/`content_mismatch`/`configuration_changed`/`original_relation_conflict`/`storage_original_busy`）、`413`（超字节/像素）、`415`（格式不支持）、`429`、`503`/`504`。

### 点云质检原件输入

`POST /projects/{pid}/point-cloud-quality/runs` 冻结 `original_contract=1`（需 `review.write` + Task 可见，不新增 `tasks:read`）；单 PCD ≤ **256 MiB**（ASCII/非压缩 binary，2 槽，每轮 ≤ 5,000 Task / 20,000 标注）。

### 已登记目录引用

引用任务带 `storage_mode=reference` + `content_sha256`（`file_path` 非 S3 key），支持图像、视频、3D 点云与多模态相机图。登记需 API `read` 探测，此后沿节点锚点、已验证原件绑定自带的模态/预算与 SHA-256 核验；手工标注与任务锁写入采用两阶段守卫：先在无行锁状态按已验证绑定执行原件回源与哈希核验，再获取短时 `Task` 行锁（锁生命周期端点仅持 `FOR SHARE`）复核原件绑定与修订未漂移，既防止长 I/O 阻塞并发读取，又在绑定或权限变化时整事务回滚。外部 S3 绑固定 VersionId 与条件 GET；SFTP 依赖服务器只读 jail + 逐级 `lstat` 与完整 SHA。

### 完整原图缓存的接入状态

引用 reader 策略 `none < preview < on_demand` 取来源请求与位置上限较小值；`on_demand` 需位置配正额度与 TTL。命中仍完整校验摘要并重检 I/O 前后权限，但不要求本地目录挂载或节点锚点；来源停用/撤权后停读缓存（缓存配额与清理见[完整原图缓存](storage-locations.md#完整原图缓存)）。

## 媒体缓存短期读取

新注册位置的缩略图、图片金字塔与视频派生走 `GET / HEAD /api/v1/media-cache/{kind}/{output_id}/{relative:path}?token=...`（`kind`: `thumbnail | image-pyramid | video-derivative`，不含完整原图缓存）。token 独立签名绑定路径、地址摘要、SHA 与期限（≤ 1 小时，免登录 Bearer），支持单段 `Range`/`If-Range`（`no-store`，不直连外部桶或经 `/minio` 代理）。
