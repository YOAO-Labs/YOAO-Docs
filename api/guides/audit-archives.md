---
audience: [dev, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 审计归档

基路径 `/api/v1/audit-logs`，列表与分页读取均**仅限当前超级管理员**（沿用账号与 API Key 角色，不增额外 scope；个人版 `YOAO_EDITION=personal` 下整组 `/audit-logs/*` 端点返 `403 team_edition_required`）。

## 端点与契约

| 端点 | 参数与响应契约 |
| --- | --- |
| `GET /api/v1/audit-logs/archives` | 按月倒序返回已发布归档数组（`year`/`month`/`object_key`/`size_bytes`/`archived_at`）；仅查数据库，不受新写入 bucket 切换或目标离线影响，未发布记录不可见 |
| `GET /api/v1/audit-logs/archives/{year}/{month}` | `year` 2000..9999、`month` 1..12、`limit` 1..1000（默认 100）、纯游标 `cursor` 与可选 `include_total`；响应 `{items, next_cursor, has_more, total, year, month}`，不返回对象存储 URL（非法游标返 `422`） |

- **固定归属与用途切换**：历史归档按创建时保存的 endpoint、bucket、object_key 与内容摘要读取，[审计归档用途切换](./storage-locations#审计归档用途切换)仅影响后续新分配；全局 S3 连接允许正常密钥轮换，物理地址不可改向；公开 `object_key` 始终为逻辑键。
- **全量核验与 `_partition_meta`**：每次分页请求均完整核验压缩文件、全部 JSONL 行、月份、顺序、行数、摘要与末尾元数据后再切片返回（分页不降低读取量）。末尾 `_partition_meta` 占一行，`total = 审计行数 + 1`；读取不要求原数据库分区仍存在。
- **核验硬预算**：压缩 ≤ 64 GiB、源内容 ≤ 256 GiB、单行 ≤ 16 MiB、审计行 ≤ 1000 万条、总耗时 ≤ 600s；超限返 `409`。

## 实时复检与错误码

服务端在存储准入后、读取完成后与返回前均重检账号、API Key、角色、归属与维护状态（中途撤权/停用可致读取后失败）；客户端取消会等待已启动物理 I/O 收尾。

| 状态码 | 含义 |
| --- | --- |
| `403` | 角色不足或原账号/凭据失效 |
| `404` | 已有已发布归属但物理对象确认缺失 |
| `409` | 缺独立归属（`audit_archive_storage_unpinned`，绝不从当前 bucket 猜测）、内容/归属不符、超核验预算或维护状态变化 |
| `422` / `503` | 参数非法 / 存储不可用或无法确认读取收尾 |
