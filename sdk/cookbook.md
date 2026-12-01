---
title: SDK Cookbook
audience: [dev]
type: how-to
status: beta
last_reviewed: 2026-12-01
---

# SDK Cookbook

以下配方默认已通过 `yoao login` 或 `YOAO_BASE_URL` / `YOAO_API_KEY` 配置凭据（`Client()` 自动回落）。

## 1. 上传数据、建项目与关联

```python
from pathlib import Path
from yoao import Client

with Client() as client:
    ds = client.datasets.create(name="demo-ds", data_type="image")
    files = sorted(p for p in Path("./imgs").rglob("*") if p.is_file())
    client.datasets.upload_files(ds.id, files, on_progress=lambda d, t, n: print(f"[{d}/{t}] {n}"))

    proj = client.projects.create(name="demo", data_type="image")
    link = client.datasets.link_project(ds.id, proj.id)
    if link.async_job_id is not None:
        client.jobs.wait(link.async_job_id)
```

## 2. 预测 dry-run 校验后导入

SDK 的 `overwrite_existing` 默认 `False`（覆盖已有预测须显式传 `True`）：

```python
import sys
from yoao import Client

with Client() as client:
    check = client.predictions.import_file("<project-id>", "preds.json", format="native_json", dry_run=True)
    if check.errors:
        print(f"dry-run 失败 ({len(check.errors)}):", check.errors[:10])
        sys.exit(1)
    result = client.predictions.import_file("<project-id>", "preds.json", format="native_json")
    print(result.imported, result.skipped)
```

## 3. 异步导出与流式下载

> 异步导出下载走无平台 Bearer 的预签名地址；若部署返回 `/minio/...` 相对路径，`base_url` 必须指向同时反代 API 与对象存储的入口（不能是纯 API 内网端口）。

```python
from yoao import Client, JobFailedError, JobTimeoutError

with Client() as client:
    job_id = client.exports.create("<project-id>", targets=["native_json"])
    try:
        job = client.exports.wait(job_id, timeout=600, on_progress=lambda j: print(f"\r{j.status} {j.progress_pct}%", end=""))
    except (JobFailedError, JobTimeoutError) as e:
        raise RuntimeError(f"导出未完成 job={job_id}: {e}") from e
    client.exports.download(job, "./export.zip")
```

## 4. 批次分配、提交、审核与导出

```python
from yoao import Client

with Client() as client:
    batch = client.batches.create("<project-id>", "round-1", dataset_id="<dataset-id>")
    client.batches.distribute("<project-id>", annotator_ids=["<ann-id>"], reviewer_ids=["<rev-id>"], only_unassigned=True)
    client.tasks.submit("<task-id>")
    client.tasks.claim_review("<task-id>")
    client.tasks.approve_review("<task-id>")
    job = client.jobs.wait(client.batches.export("<project-id>", batch.id, targets=["native_json"]))
    client.exports.download(job, "./batch-export.zip")
```

## 5. 自定义推理插件

SDK 开发见[快速开发推理插件](/plugins/sdk/inference-quickstart)，裸 HTTP 教程见[从零编写兼容 HTTP 后端](/plugins/protocols/http-from-scratch)。

## 6. 冻结数据并提交训练 {#_6-冻结数据并提交训练}

将创建请求落盘以实现幂等重放（网络不确定时重跑复用原 `request_id`，改条件须换新文件；超时不自动取消远端任务）：

```python
from pathlib import Path
import time
from uuid import uuid4
from yoao import Client, TrainingConfiguration, TrainingDatasetCreate, TrainingDatasetSelection, TrainingRunCreate

PROJECT_ID = "<project-id>"
ds_file = Path(f"{PROJECT_ID}.dataset-request.json")
run_file = Path(f"{PROJECT_ID}.run-request.json")

with Client() as client:
    if ds_file.exists():
        ds_req = TrainingDatasetCreate.model_validate_json(ds_file.read_text("utf-8"))
    else:
        sel = TrainingDatasetSelection(task="detect", mode="reviewed")
        chk = client.training_datasets.preflight(PROJECT_ID, sel)
        if not chk.ready:
            raise RuntimeError(f"数据预检未通过: {chk.issues}")
        ds_req = TrainingDatasetCreate(**sel.model_dump(mode="json", exclude_unset=True),
                                       name="reviewed-detection", request_id=uuid4(), preflight_digest=chk.digest)
        ds_file.write_text(ds_req.model_dump_json(exclude_unset=True), "utf-8")

    ver = client.training_datasets.create(PROJECT_ID, ds_req)
    deadline = time.monotonic() + 600
    while ver.status != "ready":
        if ver.status in {"failed", "cancelled"} or time.monotonic() >= deadline:
            raise RuntimeError(f"数据版本 {ver.id} 状态={ver.status}")
        time.sleep(2)
        ver = client.training_datasets.get(PROJECT_ID, ver.id)

    if run_file.exists():
        run_req = TrainingRunCreate.model_validate_json(run_file.read_text("utf-8"))
    else:
        schema = client.training_runs.parameter_schema(PROJECT_ID, framework="ultralytics", base_model="yolo11n")
        values = {f.key: f.default for f in schema.fields if f.status == "editable"}
        values.update(epochs=1, batch=1)
        draft = TrainingRunCreate(
            name="one-epoch", task="detect", dataset_id=ver.id, framework="ultralytics", base_model="yolo11n",
            request_id=uuid4(),
            configuration=TrainingConfiguration(schema_id=schema.schema_id, schema_digest=schema.schema_digest, values=values),
        )
        chk = client.training_runs.preflight(PROJECT_ID, draft)
        run_req = draft.model_copy(update={"preflight_digest": chk.config_digest})
        run_file.write_text(run_req.model_dump_json(exclude_unset=True), "utf-8")

    run = client.training_runs.create(PROJECT_ID, run_req)
    deadline = time.monotonic() + 1800
    while True:
        detail = client.training_runs.get(PROJECT_ID, run.id)
        if detail.run.status == "succeeded":
            break
        if detail.run.status in {"failed", "cancelled", "lost"} or time.monotonic() >= deadline:
            raise RuntimeError(f"实验 {run.id} 状态={detail.run.status}")
        time.sleep(2)
    att = next(a for a in detail.attempts if a.id == detail.run.current_attempt_id)
    w = next(k for k, v in att.artifacts.items() if v["role"] == "weights")
    client.training_runs.download_artifact(PROJECT_ID, run.id, att.id, w, "./weights.pt")
```

> 恢复前须先核对 `training_runs.recovery(PROJECT_ID, run_id)` 的 `eligible` 与 `reasons`，409 时重预检，不自动替换为基座权重。

## 7. 模型回流、评估与发布

注册、部署、逐样本评估与发布相互独立；发布须读取 `model_releases.list()` 当前 `generation` 并提交 `expected_generation` + `sample_confirmed=True`（409 人工刷新确认；回退用 `rollback_from_id`）：

```python
from uuid import uuid4
from yoao import Client, TrainedModelCreateRequest, ModelDeploymentCreateRequest

with Client() as client:
    detail = client.training_runs.get("<project-id>", "<run-id>")
    if not (detail.registration_eligibility and detail.registration_eligibility.qualified):
        raise RuntimeError("未满足模型回流资格")
    model = client.trained_models.create("<project-id>", TrainedModelCreateRequest(
        request_id=uuid4(), name="review-candidate", run_id="<run-id>", attempt_id="<attempt-id>", bindings=["car"],
    ))
    dep = client.trained_models.deploy("<project-id>", model.id, ModelDeploymentCreateRequest(registry_id="<registry-id>"))
    qual = client.sample_evaluations.qualification("<project-id>", model_version_id=model.id, deployment_id=dep.id)
    print(model.id, dep.status, qual.model_dump(mode="json"))
```

## 8. 参数搜索与主动学习

两者均须先 `preview` 核对预算并带回 `preview_digest`（Study 幂等键为 `base.request_id`；主动学习 `decide` 接纳仅建普通人工批次，不自动标注或发布）：

```bash
yoao learning studies preview --project "$PROJECT_ID" --body study-request.json --json
yoao learning studies create --project "$PROJECT_ID" --body study-confirmed.json --yes --json
yoao learning active-learning preview --project "$PROJECT_ID" --body selection.json --json
yoao learning active-learning create --project "$PROJECT_ID" --body round-request.json --yes --json
yoao learning active-learning decide "$ROUND_ID" --project "$PROJECT_ID" --body decision.json --yes --json
```

## 9. 范围导出与同步 VOC {#_9-范围导出与同步-voc}

视频 `scope`（帧闭区间 `VideoExportFrameSelection` 或分段 `VideoExportSegmentSelection`）与点云 `LidarExportOptions` 须通过 `ExportRequestBody` JSON body 发送；VOC 为同步认证 POST ZIP（无 Job ID，不可与其他格式混选或传 `--no-wait`）：

```python
from yoao import Client, ExportRequestBody, VideoExportScopeRequest, VideoExportFrameSelection

with Client() as client:
    body = ExportRequestBody(scope=VideoExportScopeRequest(
        task_id="<video-task-id>", selection=VideoExportFrameSelection(from_frame=120, to_frame=240),
    ))
    job = client.exports.wait(client.exports.create("<video-project-id>", targets=["video_json"], body=body), timeout=600)
    client.exports.download(job, "./video-range.zip")

    client.exports.download_voc("<image-project-id>", "./project-voc.zip")
    client.batches.download_voc("<image-project-id>", "<batch-id>", "./batch-voc.zip")
```

```bash
yoao export project "$VIDEO_PROJECT_ID" --target video_json --body export-scope.json --out ./video-range.zip --json
yoao export project "$IMAGE_PROJECT_ID" --target voc --out ./project-voc.zip --json
yoao batches download-voc "$IMAGE_PROJECT_ID" "$BATCH_ID" --out ./batch-voc.zip --json
```
