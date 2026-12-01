---
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# BUG 反馈与截图附件

基路径 `/api/v1/bug_reports`，全部入口需 `Authorization: Bearer <token>`（沿用账号与 API Key 角色，不增 scope）。

## 认证字节上传与一次性绑定

1. **上传字节**：`POST /screenshot/upload?file_name=<URL编码文件名>`，请求体直接发原始图片字节（**非 multipart**），`Content-Type` 限 `image/png` / `image/jpeg` / `image/webp`（上限 **10 MiB**、**4,000 万像素**；文件名 ≤ 255 字符，禁路径分隔符与控制字符）。
2. **提交绑定**：将返回的回执 `{storageKey, fileName, mimeType, size}`（最多 5 项）写入 `POST /bug_reports` 的 `attachments`。须为本人已核验、未过期、未绑定回执且元数据完全匹配；**一次性绑定**（删反馈后不可复用）。兼容字段 `screenshot_url` 仅可填首附件相同键（缺 `attachments` 时可单键展开，拒任意 URL 或他人键）。
3. **固定 180 天保存期**：自上传起算，绑定与下载不延长；不确定写入留独立责任记录，后台不按年龄清未确认上传。
4. **旧入口已退役**：`POST /screenshot/upload-init` 合法请求返 `409 bug_attachment_upload_init_retired`（`detail.upload_path` 指引新入口），非法 MIME 仍返 `422`。

## 核验下载、错误码与删除

`GET /{report_id}/attachments/download?key=<URL编码键>` 返回 `200` 原始已核验图片字节（`Cache-Control: private, no-store`，**不再返 302 或对象存储 URL**；浏览器走认证 fetch → Blob URL）。上传与下载在外部 I/O 后均重检账号、原 API Key、可见性与维护状态。

| 状态码 | 含义 |
| --- | --- |
| `400` / `403` | 键未登记在该反馈 / 凭据失效或不可见 |
| `404` / `410` | 反馈或对象不存在 / 超过 180 天保存期 |
| `409` | 未知旧归属、回执/绑定不符、损坏或维护状态变化 |
| `413` / `422` / `503` | 超 10 MiB / 字段或图片非法 / 存储不可用或未确认收尾 |

- **删除与历史记录**：`DELETE /{report_id}` 事务内退休附件并删反馈/评论，提交后异步清理（未结束读取推迟删除，失败由 cleanup 队列每日重试）；缺独立回执的旧附件不从当前桶猜测读取或删除。
- **用途切换**：超管可通过[报告附件用途切换](/api/guides/storage-locations#报告附件用途切换)切新分配落点，旧附件与在途上传保留原位置与完整 SHA/版本校验，逻辑键不变。
