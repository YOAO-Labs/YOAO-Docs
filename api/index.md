---
title: API 与 SDK 文档
pageClass: docs-hub-page
aside: false
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-07
---

# API 与 SDK 文档

后端基于 FastAPI，遵循 OpenAPI 3.1；官方同步提供 Python 库 `yoao-sdk`、`yoao` CLI 与 TUI（见[Platform API SDK](/sdk/)）。

<div class="doc-card-grid">
  <DocLinkCard title="认证与第一条请求" desc="获取 Token，配置认证头并开始调用 API" href="/api/guides/auth" />
  <DocLinkCard title="Platform API SDK 与 CLI" desc="使用 yoao-sdk Python 库、yoao CLI 与 TUI" href="/sdk/" />
  <DocLinkCard title="操作任务与标注" desc="读取任务，写入标注并处理候选结果" href="/api/guides/tasks-and-annotations" />
  <DocLinkCard title="查询异步任务" desc="发起、查询、取消和重试后台作业" href="/api/guides/async-jobs" />
</div>

## 基本约定

- **本地基地址 / 前缀**：`http://localhost:8000` · `/api/v1`
- **认证**：`Authorization: Bearer <jwt-or-ak-key>`（登录 `POST /api/v1/auth/login`）
- **错误与限流**：`{"detail": "<message>"}` / `{"detail": {"code": "..."}}` / Pydantic 校验数组；用户级限流超限返 `429`
- **分页约定**：全站列表接口统一采用纯 Keyset 游标分页（查询参数 `cursor`、`limit`、可选 `include_total`；响应信封 `{items, next_cursor, has_more, total}`）。首页默认返回精确 `total`，携带 `cursor` 的深页默认跳过 `COUNT(*)` 返回 `total: null`（需精确总数时显式传 `include_total=true`）；游标与当前筛选/排序条件绑定，篡改、格式错误或跨条件复用返 `422`；已全面移除 `offset` / `page` / `page_size` / `pages`

### 超管模型服务运维与插件资产契约要点

- **托管凭据初始化**：`GET /api/v1/admin/ml-integrations/managed-auth` 与 `POST .../managed-auth/initialize`（`providers` 可选 `gsam2`/`sam3`/`yolo`/`onnxtools`/`rapidocr`，省略表示全量）。响应不返回密钥或路径，`credential_state=ready` 仅表示本地已保存（认证仍须握手确认）；保留既有手动 Token，不自动注册或启用项目。
- **本机维护作业**：先 `GET /api/v1/admin/ml-backend-operations/status` 取 `can_maintain` 与目标身份，再 `POST .../jobs` 传 `provider`/`expected_deployment`/`expected_runner_id`，查 `GET .../jobs/{id}`（SAM 为 `building`，独立插件为 `pulling`）。目标变化返 `409`（禁自动重试）；需先装[宿主机维护程序](/ops/deploy/ml-backend-maintenance)，API 不接任意命令或返回原始构建日志。
- **推理插件资产与格式**：`managed_model_compatibility[].format` 为必填可空字段（`null` 表示原生无独立导出格式 checkpoint，缺字段 ≠ `null`）。`GET`/`PUT /api/v1/admin/ml-integrations/plugins/installations/{installation_id}/assets` 用预期修订提交完整替换决策（并发返 `409`），详见[安装推理插件](/plugins/manage/inference-install#可安装推理插件)。

## 专题分区

- **认证与账号**：[认证](./guides/auth) · [Identity 运行时](./guides/identity-runtime) · [Identity 运维与测试数据](./guides/identity-operator-data)
- **项目与标注**：[项目](./guides/projects)（含[项目可用模型目录](./guides/projects#项目可用模型目录)）· [任务与标注](./guides/tasks-and-annotations) · [预测与作业](./guides/predictions) · [Labeling 运行时](./guides/labeling-runtime) · [Mask 内容服务](./guides/mask-content) · [Workspace 运行时](./guides/workspace-runtime)
- **数据集与存储**：[数据集上传与扫描](./guides/datasets) · [目录来源与观测扫描](./guides/dataset-sources) · [受控存储位置与迁移](./guides/storage-locations) · [存储连接器](./guides/storage-connections) · [内容核验与严格读取](./guides/verified-content) · [只读站点 Agent](./guides/site-agents) · [视频派生媒体](./guides/video-derivatives) · [独立素材探测](./guides/media-probe)
- **异步任务与导入导出**：[异步任务](./guides/async-jobs) · [视频追踪作业](./guides/video-tracker-jobs) · [导出](./guides/export) · [预测导入](./guides/import) · [模块数据边界](./guides/module-data)
- **模型、训练与治理**：[在线学习与模型训练](./guides/training-datasets) · [ML Backend](./guides/ml-backend) · [Inference 运行时](./guides/inference-runtime) · [WebSocket](./guides/websocket) · [系统设置](./guides/system-settings) · [审计归档](./guides/audit-archives) · [审计月报](./guides/audit-summary) · [Audit 运行时](./guides/audit-runtime) · [BUG 反馈与截图附件](./guides/bug-reports)
- **全量路由**：[全部路由索引（自动生成）](./guides/_routes.generated)

## OpenAPI 静态契约与实时文档

仓库真值：`apps/api/openapi.snapshot.json`（CI 强校验一致；前端 `pnpm codegen` 生成 `apps/web/src/api/generated/`）。本地启动后端可访问 [Swagger UI](http://localhost:8000/docs)、[ReDoc](http://localhost:8000/redoc) 或 [live openapi.json](http://localhost:8000/openapi.json)。

下载：[openapi.json](../openapi.json) · [全屏 OpenAPI Reference](/api-reference.html)

<ApiReferenceFrame />
