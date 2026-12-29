---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 场景、位姿与标定

场景、素材帧序号、位姿与标定由后端 API 统一维护（关联接口见[素材目录与关联](./assets-catalog)）。任务、相机链接与轨迹组合查询由标注域服务持有。

## 公开行为与幂等

| 操作 | 关键约束 |
| --- | --- |
| Scene 列表 / 详情 / `trajectory` | 不存在的 Dataset 列表为空，不存在的 Scene 返 `404` |
| Scene `PATCH` | 省略/`null` 不改，`source_metadata: {}` 清空；同 Dataset 重名 `409` 全回滚；支持 UUID `Idempotency-Key` |
| 场景回填 & 坐标系推断 | 支持 `single`/`per_subdirectory`/`auto` 与 dry-run（支持 `Idempotency-Key`）；推断优先链接相机→前相机→投票 |
| 相机标定历史与 `PATCH` | 须带期望 `revision` 与 `digest`（`409` 重读不自动重发；跨项目共用素材仅超管可改；支持 `Idempotency-Key`） |

## 一致性与权限要点

- **标定摘要算法不可更改**：必须经 `SensorCalibration` 归一化、排序紧凑 JSON 并计算 SHA-256（不可用 PG JSONB 文本重算，防 `-0.0` 归一化改写版本身份）；历史无持久修订的合法旧标定返回虚拟 `revision=1, created_at=null`。
- **事务与权限隔离**：Scene、布局、位姿与标定写入与不可变操作回执同事务提交（标定同步写历史修订与审计）。相机成员标注仅核对当前标注权与相机链接，不要求素材标定管理权。后台点云准备读取标定文件使用固定 datasets 桶与 S3 条件读（锁外 I/O，不覆盖人工修订）。
- **nuScenes 导入与 `.bin` 点云布局**：导入同事务组合准备与 provenance，只填缺失摘要，不覆写已有摘要。对于无头二进制 `.bin` 点云，任务点云清单 `GET /api/v1/tasks/{task_id}/point-cloud/manifest` 返回可选 `bin_layout`（如 `xyz_f32` / `xyzi_f32` / `xyzir_f32` / `xyzrgb_f32`），与 `GET /api/v1/dataset-sources/capabilities` 声明保持一致。
