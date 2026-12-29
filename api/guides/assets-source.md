---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-17
---

# 素材来源与独立核验

单文件上传、Dataset/Item 删除、同步 ZIP 入库与旧桶扫描在 API 内复用 `apps/storage-gateway` 工作流（调用方事务）；连接器导入的准确版本回读、持久恢复与 Native 金字塔签名由独立 Source 进程持有专用凭据执行。

## 公开入口与删除保护

| 公开 REST | 权限 | 核心返回与错误 |
| --- | --- | --- |
| `POST /datasets/{id}/items/upload-init` / `upload-complete/{item_id}` | 活跃账号 | `item_id/upload_url/expires_in`（900s）；缺失 `400`、重复 `409` |
| `DELETE /datasets/{id}` & `/items/{item_id}` | 全局素材库管理员 | `204`；存在引用（`detail.code=source_in_use`）、忙锁（`source_busy`）或幂等冲突（`operation_conflict`）返 `409` |
| `POST /datasets/{id}/items/upload-zip` | 活跃账号 + `datasets:write` | 同步入库（压缩包与展开各 ≤ 200 MiB、≤ 5000 文件、单文件 ≤ 100 MiB、压缩比 ≤ 100:1、中央目录 ≤ 10000） |
| `POST /datasets/{id}/items/scan` | 管理员 + `datasets:write` | 仅扫 datasets 桶精确 `{Dataset.name}/` legacy 前缀（拒 `dataset-sources`/`dataset-uploads`），不复制不删对象 |

- **来源删除围栏**：检查所在场景轨迹/操作/质量历史、视频章节、活跃媒体作业、未完成清单与保留输入；场景锁先于素材锁取得，通过前不写审计/清理任务；取消 tracker 或软删相机标注仍保留历史引用。原始字节始终保留。
- **幂等与不可变路径**：`upload-init` 的 UUID `Idempotency-Key` 即未来 Item UUID；`upload-complete`、ZIP（绑归档 SHA-256）与扫描均支持独立 UUID `Idempotency-Key`。新字节写入不可变路径 `dataset-sources/{dataset_id}/{item_id}/{publication_id}/{logical_relpath}`，DB 回滚时不自动删已复制对象。
- **指南素材边界**：指南图片不走 Assets Source，由受管上传与 Workspace Configuration 持有发布与 CAS。
- **连接器管理（`aap-assets-connections/v1`）**：列表/读取常驻 API 不碰密文；配置 `ASSETS_SOURCE_URL` + `ASSETS_SOURCE_TOKEN` 时创建/更新/删除/测试走独立 Source（远程失败不回退；支持 UUID `Idempotency-Key`，创建 ID 等于该键；测试失败仅返安全错误类）。

## 权限隔离与启动

Source 控制 LOGIN、保存 I/O LOGIN（见[保存 I/O 授权](/ops/deploy/docker-compose#source-registered-io)）与 Importer LOGIN 严格隔离，均无业务表/序列权限；媒体派发 outbox 仅由 API maintenance relay 消费。S3 身份限 `dataset-uploads/*`（Get/Put）、datasets 桶历史读与 `dataset-sources/*`（Put/Abort/`GetObjectVersion`），禁删对象；Native 金字塔签名另配独立只读 S3 身份。

```bash
docker compose -f docker-compose.yml -f infra/compose/docker-compose.assets-source.yml \
  up -d --build --wait assets-source
```

> 仍有已登记原件、在途导入或历史 Native 输出依赖 Source 时不可停用或清空 URL。

## 持久连接器导入

`POST /api/v1/datasets/{dataset_id}/import-from-connection` 返回 `202` + `job_id`（支持 UUID `Idempotency-Key`，同键换请求 `409`），受理时冻结预算与加密凭据快照（删连接器不撤已受理作业；执行期重读最新主机白名单）。

- **独立 Importer（`aap-dataset-import/v1`）**：`python -m yoao_storage_gateway_import` 持独立 DB 身份轮询作业，不依赖 API/ORM/Celery/Redis；清单先落盘再复制，单条目 + Labeling append + 游标同事务提交，失租/取消立即停 I/O。
- **Source 所属核验**：Importer 调用内部 `POST /v1/import/verify` / `verify-status`（仅接收 `job_id/lease_token/entry_index/item_id/creation_id/operation_id/mode` 7 字段，不传 endpoint/key，不返回字节）。独立密钥 `ASSETS_SOURCE_IMPORT_VERIFY_TOKEN` / `ASSETS_IMPORT_VERIFY_TOKEN` **不得与 `ASSETS_SOURCE_TOKEN` 相同**；总超时 `ASSETS_SOURCE_IMPORT_VERIFY_TIMEOUT_SECONDS` 默认 120s、上限 600s。发布与重复跳过必须带匹配的 `verification_operation_id`（`0453_import_original_completion.schema.json`）；缺 `GetObjectVersion` 权限或准确版本即失败，不改读当前版本。

```bash
docker compose -f docker-compose.yml -f infra/compose/docker-compose.assets-source.yml \
  -f infra/compose/docker-compose.assets-import.yml up -d --build --wait assets-import
docker compose -f docker-compose.yml -f infra/compose/docker-compose.assets-source.yml \
  -f infra/compose/docker-compose.assets-import.yml exec assets-import \
  python -m yoao_storage_gateway_import --healthcheck
```

升级前先排空旧导入，再应用数据库迁移、`pg-assets-grants.sql`（`-v grant_import=1`）并核对 maintenance relay `app.workers.dataset_import_delivery.relay_dataset_import_deliveries` 已调度（`--once` 会推进业务，非探针）。
