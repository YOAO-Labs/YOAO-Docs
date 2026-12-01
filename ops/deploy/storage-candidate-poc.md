---
title: 对象存储候选本地验证
audience: [ops, dev]
type: how-to
status: stable
last_reviewed: 2026-10-25
---

# 对象存储候选本地验证

`verify_storage_candidates.py` 在独立短期容器中顺序验证锁定的 SeaweedFS 与 RustFS 构建（输入固定 `scripts/storage_s3_candidates.lock.json`），不读 `.env`、不连业务库或现有 MinIO。`selection_ready` 与 `production_ready` 始终为 `false`。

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

验证 Native 回收必需的有界 `ListMultipartUploads`、重启完整枚举、条件删与受限 IAM 策略（复用锁定 SeaweedFS 镜像，仅发布自有 Docker bridge 私有网关）：

```bash
apps/api/.venv/bin/python scripts/verify_native_storage_contract.py \
  --manifest /tmp/native-storage-owner.json \
  --report /tmp/native-storage-contract.json
```

- 实测 122 个上传按 `100 + 22` 分页，重启后双游标续页一致；条件读写删、精确旧版本删除、媒体缓存绑定探针（`media_cache_storage_target.probe_target`）与受限策略全部通过。策略**必须显式拒绝 `AbortMultipartUpload` 与 `ListMultipartUploadParts`**（缺拒绝时该构建会将 `PutObject` 扩权）。
- **普通 Native 整链验收**：`tests/test_native_pyramid_lifecycle_live.py` 位于独占 `native-lifecycle` profile（先跑上述合同并退休资源，再建新 Native 提供方验证 A→B 切换、独立读与回收；不替代 8K 浏览器、通用 S3 选型或生产容量验收）。
