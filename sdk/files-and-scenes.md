---
title: 文件上传与数据集场景
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-01
---

# 文件上传与数据集场景

`client.files` 管理直接挂在项目任务上的文件上传，`client.scenes` 管理全局数据集目录中的场景与有序位姿。文件 task ID、dataset ID、scene ID 互不相同，且与 `client.datasets.upload_files()` 不是同一套上传路径。

## 任务文件三步上传与下载

初始化、上传字节、确认完成三阶段分离（要求项目负责人或超管；失败不建占位任务或签发 URL）：

```python
from yoao import Client, FileUploadInitRequest

with Client() as client:
    upload = client.files.upload_init(FileUploadInitRequest(
        project_id="<project-uuid>", file_name="frame.jpg", content_type="image/jpeg",
    ))
    client.files.upload_content(upload, "frame.jpg", content_type="image/jpeg")
    receipt = client.files.upload_complete(upload.task_id)
```

```bash
yoao files upload-init --project-id "$PROJECT_ID" --file-name frame.jpg --content-type image/jpeg --yes --json > upload.json
yoao files upload-content --init upload.json --file frame.jpg --content-type image/jpeg --yes --json
yoao files upload-complete "$TASK_ID" --yes --json
yoao files download "$TASK_ID" -o downloaded-frame.jpg
yoao files backfill-thumbnails "$PROJECT_ID" --yes --json
```

- **直传约束**：`upload_init` 创建 `uploading` 任务并返回约 15 分钟有效的 PUT URL；`upload_content` 使用相同 `Content-Type` 流式直传，**不带平台 Authorization、不跟随重定向、不自动重试**。结果不确定时先核对 `task_id` 与存储状态，勿重复初始化。
- **完成回执**：`upload_complete` 核验对象存在、切任务为 `pending` 并排队缩略图（回执 ≠ 缩略图已就绪，非通用 AsyncJob）。
- **下载**：通过带平台认证的内容入口传输（不再签发可绕过后续鉴权的直链），校验 SHA-256 与大小后原子替换目标。
- **缩略图回填**：`backfill-thumbnails` 返回持久回执（`operation_id`/`job_id`/`status`/`accepted_before`），通过 `jobs.get(job_id)` 跟进；回执丢失时复用原 `Idempotency-Key`。

## 读取与更新数据集场景

```python
from yoao import Client

with Client() as client:
    scenes = client.scenes.list("<dataset-uuid>")
    if scenes:
        scene = client.scenes.get(scenes[0].id)
        trajectory = client.scenes.trajectory(scene.id)
```

```bash
yoao scenes list --dataset-id "$DATASET_ID" --json
yoao scenes get "$SCENE_ID" --json
yoao scenes trajectory "$SCENE_ID" --json
yoao scenes update "$SCENE_ID" --body scene-patch.json --yes --json
```

- **读取契约**：`list` 返回未分页数组；`trajectory` 返回按 `frame_index` 排序的位姿数组（`ego_translation`/`ego_rotation`/时间戳/来源元数据，非标注或追踪候选）。数据集目录采用全局读策略，API key 需 `datasets:read`。
- **更新边界**：仅 `project_admin`/`super_admin` 可改名称、来源格式与元数据。`PATCH` 将 `null` 视为不修改，`source_metadata={}` 才清空元数据；**无 CAS revision**，切勿将旧 `GET` 整份回写；重名返 `409`。CLI `update` 至少含一个非 null 字段，支持 `--body -`。
