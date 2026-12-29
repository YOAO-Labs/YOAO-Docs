---
title: 对象存储候选本地验证
audience: [ops, dev]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 对象存储候选本地验证

平台默认 Compose、CI 与测试夹具现已切换为 **RustFS 1.1.0**（环境变量统一为 `S3_*`，随附 `scripts/s3_admin_cli.py` 与 `/usr/bin/rc`）。`verify_storage_candidates.py` 保留为独立短期容器基准工具，按 `scripts/storage_s3_candidates.lock.json` 顺序验证锁定的 SeaweedFS 4.49 与 RustFS 1.0.3 候选构建，不读 `.env`、不连业务库或现有 S3 实例；报告中的 `selection_ready` 与 `production_ready` 始终为 `false`。

## 运行与清理

先按 `linux/amd64` 拉取锁文件中的三个固定 `@sha256:...` 镜像，再运行（报告与 manifest 路径须尚不存在，权限 `0600`）：

```sh
mkdir -m 700 /private/storage-poc
PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python \
  scripts/verify_storage_candidates.py run \
  --manifest /private/storage-poc/owner.json \
  --report /private/storage-poc/comparison.json \
  --concurrent-load-note '共享宿主机，记录本次已知并行负载'

# 进程被硬杀后的显式恢复清理（按精确 owner 核对，严禁前缀批量删）
PYTHONDONTWRITEBYTECODE=1 apps/api/.venv/bin/python \
  scripts/verify_storage_candidates.py cleanup \
  --manifest /private/storage-poc/owner.json
```

退出码：`0` 执行与清理完成（仍须读 `local_baseline_passed`）、`1` 未完整完成、`2` 参数 / 所有权错误、`130` 信号中断。每候选预算：4 CPU / 8 GiB / ≤256 键 / 各向 ≤1 GiB / 15m，boto3 连接 3s / 读 15s / 重试 0。

## 2026-10-25 本地实测摘要

50 项记录中 37 通过、1 失败、12 未执行（`native_expiry / real_tls / disk_full / multinode_failure / rolling_upgrade / existing_frozen_business` 均为 `not_run`）。**SeaweedFS** 本地基线通过；**RustFS** 因显式 SSE-S3 探测（`encryption_probe`）返回 `InvalidRequest` 未通过基线（当前平台未请求 SSE）。两者均通过基础读写、条件创建、版本 / mutable null、multipart、PNG/MP4/ZIP、签名、同/跨域浏览器（4 场景 0 页面异常）、生命周期、重启、写中强杀与同版本卷恢复。

| 8 对象（2.75 MiB）上中位 / p95（ms） | SeaweedFS | RustFS |
| --- | --- | --- |
| PUT 并发 1 / 4 | 8.27 / 27.03 · 14.69 / 33.87 | 56.19 / 83.18 · 65.88 / 72.63 |
| GET 并发 1 / 4 | 3.79 / 11.09 · 8.56 / 14.93 | 4.14 / 8.03 · 8.39 / 17.87 |

（短窗口共享负载样本，不代表生产 SLO。）

## Native 输出目标的单独资格

Native 金字塔回收要求目标对象存储具备有界 `ListMultipartUploads`、重启后双游标完整枚举、条件删与受限 IAM 策略（策略**必须显式拒绝 `AbortMultipartUpload` 与 `ListMultipartUploadParts`**，避免 `PutObject` 扩权）。

- 早期一次性本地合同驱动脚本 `verify_native_storage_contract.py` 与独占 profile 用例 `test_native_pyramid_lifecycle_live.py` 已随仓库脚本清理退役；当前自动化验证由 `scripts/tests/test_storage_s3_contract.py` 与 `apps/api/tests/test_native_pyramid_read_permits.py` 持续覆盖。
- 实测历史基线中 SeaweedFS 122 个上传按 `100 + 22` 分页，重启后双游标续页一致，条件读写删、精确旧版本删除与媒体缓存绑定探针全部通过；生产启用 Native 回收前仍须按实际目标存储版本核验上述合同。
