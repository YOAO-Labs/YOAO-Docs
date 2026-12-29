---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# API Schema 边界（DB ↔ API ↔ 前端）

DB `predictions.result` 保留 Label Studio 标准 `{type, value, score}` JSONB（写路径原样存储），读路径在 `services/prediction.py:to_internal_shape` 单点转换为平台内部强类型 `PredictionShape`（`{type, tool_unit_id, class_name, geometry, confidence}`），再经 `@hey-api/openapi-ts` 生成前端 TypeScript 类型（`apps/web/src/api/generated/types.gen.ts`）。

## `to_internal_shape()` 最小不变量

由后端预测与回流测试（如 `apps/api/tests/test_trained_models.py`）及 OpenAPI 契约测试（`packages/python-sdk/tests/test_openapi_contract.py`）共同守护：

1. **Idempotent**：二次调用结果与首次一致。
2. **`geometry` pass-through 优先**：同时含 `geometry` 与 `value` 时直接走内部 shape。
3. **非标字段无损**：已是内部 shape 时原对象返回；缺 `tool_unit_id` 时就地 mutate 回填（`derive_tool_unit_from_ls_type`）。

> 未知 `type` 会 pass-through 导致 `geometry={}` 并被前端 `predictionsToBoxes` 忽略；后端打 WARN 并递增 `unknown_prediction_type_total` 指标。

## OpenAPI Codegen

```bash
cd apps/api && uv run python ../../scripts/ops/export_openapi.py   # 刷新 apps/api/openapi.snapshot.json
pnpm codegen                                                    # 生成 apps/web/src/api/generated/types.gen.ts
```

`pnpm dev:web` / `pnpm build:web` 启动前自动跑 `apps/web/scripts/codegen-if-changed.mjs`；CI 跑 `pnpm openapi:check`。`AsyncJobOut`、`PredictionShape` / `PredictionResponse` 与 `ToolBinding` / `ToolClassEntry` 均从 codegen 派生。

## Capability Registry Codegen

`apps/inference/src/yoao_inference/capability_registry.py` 是受控词表（task/infra/modality/geometry/prompt）单源真值：

```bash
cd apps/api && uv run python ../../scripts/ops/export_capability_registry.py   # 刷新 apps/api/capability-registry.snapshot.json（须提交）
cd ../.. && pnpm codegen                                                   # 生成 apps/web/src/api/generated/capabilityVocab.gen.ts
```

CI 通过 `export_capability_registry.py --check` 检测漂移。

## 核心契约边界

- **工具维度 Schema（[ADR-0026](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0026-tool-unit-class-and-attribute-binding.md)）**：`projects.tool_bindings` 为唯一存储真值，旧扁平 `classes`/`classes_config`/`attribute_schema` 由 `ProjectOut`/`ProjectTemplateOut` 读时派生；输入侧保留 `coalesce_legacy_into_tool_bindings` 兼容旧客户端。前端 `constants/toolUnits.ts` 须与后端 `_jsonb_types.ToolUnitId` 严格对齐。
- **原生 JSON**：`yoao` schema `2.0` 含 `project.tool_bindings`、媒体块与以 SHA-256 为键的 portable `mask_objects`；仅历史 `1.x` 文件使用 `aap` 身份（见[导入 API](/api/guides/import#aap-json-格式)）。
- **健康、导出与 CLI 错误**：`/health[/db|/redis|/minio|/celery]`（`/health/minio` 路径保留兼容，底层默认探测 RustFS/S3）绑定强类型 `HealthCheck`/`HealthReport`（正常 `200`/异常 `503`，未认证自动脱敏）；导出范围参数走请求体 `ExportRequestBody`；CLI `--error-format json` 向 stderr 输出单 JSON 错误对象。
- **Raster Mask 边界**：`raster_mask`/`video_mask`/`video_track_mask` 仅存 `CocoRleMaskRef`（不内联 `counts[]`），写前先读 `GET /tasks/{id}/mask-capabilities`；同 `region` 原位转换或内容替换须带 `If-Match`（缺返 `428`，冲突 `409`）。多对象变更走独立 `MaskMutationCommitRequest/Response`（前端 `maskMutations.ts` 与后端保持 canonical SHA-256 一致）。
