---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# 场景、位姿与标定

场景、素材帧序号、位姿与标定由 Assets 持有，产品在调用方会话调用[Catalog 原生能力](./assets-catalog)（22 项空间能力，协议 `aap-assets-spatial/v1`，冻结 schema 位于 `spatial_contract.schema.json` / `0216_assets_spatial.schema.json`）。任务、相机链接与轨迹组合查询仍由 Labeling 持有。

## 公开行为与幂等

| 操作 | 关键约束 |
| --- | --- |
| Scene 列表 / 详情 / `trajectory` | 不存在的 Dataset 列表为空，不存在的 Scene 返 `404` |
| Scene `PATCH` | 省略/`null` 不改，`source_metadata: {}` 清空；同 Dataset 重名 `409` 全回滚；支持 UUID `Idempotency-Key` |
| 场景回填 & 坐标系推断 | 支持 `single`/`per_subdirectory`/`auto` 与 dry-run（支持 `Idempotency-Key`）；推断优先链接相机→前相机→投票 |
| 相机标定历史与 `PATCH` | 须带期望 `revision` 与 `digest`（`409` 重读不自动重发；跨项目共用素材仅超管可改；支持 `Idempotency-Key`） |

## 内部契约与一致性要点

- **分页与预算**：原生读按游标分页（≤ 500 条/页、单页响应 ≤ 16 MiB），消费方须核对来源快照摘要、有序无重复与完成标志；公开 REST 仍返回完整轨迹。
- **标定摘要算法不可更改**：必须经 `SensorCalibration` 归一化 → 排序紧凑 JSON → SHA-256（不可用 PG JSONB 文本重算，防 `-0.0` 归一化改写版本身份）；历史无持久修订的合法旧标定返回虚拟 `revision=1, created_at=null`。
- **事务与权限隔离**：Scene/布局/位姿/标定写入与不可变操作回执同事务提交（标定同步写历史修订与审计）。相机成员标注仅核对当前标注权与相机链接，不要求素材标定管理权。后台点云准备读取标定文件使用固定 datasets 桶 + S3 条件读（锁外 I/O，不覆盖人工修订）。
- **只读投影与导入**：过滤/计数用 `spatial_item_references` 与 `spatial_scene_references`；nuScenes 导入同事务组合准备与 provenance（只填缺失摘要不覆写已有摘要）。独立 Catalog 工件可分开配置 `ASSETS_CATALOG_S3_ENDPOINT`（内网读）与 `ASSETS_CATALOG_S3_PUBLIC_ENDPOINT`（浏览器签名）。
