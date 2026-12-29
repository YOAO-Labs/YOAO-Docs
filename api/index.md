---
title: API 与 SDK 文档
pageClass: docs-hub-page
aside: false
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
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
- **认证**：`Authorization: Bearer <jwt-or-ak-key>`（登录 `POST /api/v1/auth/login`；个人桌面版启动交换 `POST /api/v1/auth/local-session/exchange`）
- **版本守卫（`YOAO_EDITION`）**：个人版（`YOAO_EDITION=personal`）关闭团队协作与账号管理端点，调用时返回 `403 {"reason": "team_edition_required"}`；桌面/个人版同时启用本机 `Origin`/`Host` 校验防止跨站或 DNS 重绑定访问
- **错误与限流**：`{"detail": "<message>"}` / `{"detail": {"code": "..."}}` / Pydantic 校验数组；用户级限流超限返 `429`
- **分页约定**：全站列表接口统一采用纯 Keyset 游标分页（查询参数 `cursor`、`limit`、可选 `include_total`；响应信封 `{items, next_cursor, has_more, total}`）。首页默认返回精确 `total`，携带 `cursor` 的深页默认跳过 `COUNT(*)` 返回 `total: null`（需精确总数时显式传 `include_total=true`）；游标与当前筛选/排序条件绑定，篡改、格式错误或跨条件复用返 `422`；已全面移除 `offset` / `page` / `page_size` / `pages`

### 超管模型服务运维与插件资产契约要点

- **单一插件清单与统一推理认证**：所有插件统一使用 `manifest.json`（`yoao-extension-manifest/v1`），四类扩展点统一支持可选包内相对 `icon` 路径，由平台清洗后通过 `GET /api/v1/plugins/icons/{sha256}.{ext}` 托管（部署器/管理员可通过 `POST /api/v1/admin/plugins/icons` 清洗发布包内图标）；目录、安装状态、可管理实例与各域管理投影统一返回 `icon_url`（替代旧版内联 `icon_data_url`）。推理服务统一通过单一 `direct_plugin` 路径接入（`auth_method` 为 `none` 或 `token`；插件仅读取 `YOAO_PLUGIN_TOKEN_FILE`）。`YOAO_MASTER_KEY` 仅挂载给 `api` 并按 HKDF 派生凭据，系统设置不再维护插件出网白名单（由 `PLUGIN_SECURITY_PROFILE` 控制 `default` / `strict` 策略）。
- **本机维护作业**：先 `GET /api/v1/admin/ml-backend-operations/status` 取 `can_maintain` 与目标身份，再 `POST .../jobs` 传 `provider`/`expected_deployment`/`expected_runner_id`，查 `GET .../jobs/{id}`（SAM 为 `building`，独立插件为 `pulling`）。目标变化返 `409`（禁自动重试）；需先装[宿主机维护程序](/ops/deploy/ml-backend-maintenance)，API 不接任意命令或返回原始构建日志。
- **推理插件资产与格式**：`managed_model_compatibility[].format` 为必填可空字段（`null` 表示原生无独立导出格式 checkpoint，缺字段 ≠ `null`）。`GET`/`PUT /api/v1/admin/ml-integrations/plugins/installations/{installation_id}/assets` 用预期修订提交完整替换决策（并发返 `409`），详见[安装推理插件](/plugins/manage/inference-install#可安装推理插件)。

## 专题分区

- **认证与账号**：[认证](./guides/auth)
- **项目与标注**：[项目](./guides/projects)（含[项目可用模型目录](./guides/projects#项目可用模型目录)）· [任务与标注](./guides/tasks-and-annotations) · [预测与作业](./guides/predictions) · [Mask 内容服务](./guides/mask-content)
- **数据集与存储**：[素材目录与关联](./guides/assets-catalog) · [场景、位姿与标定](./guides/assets-spatial) · [数据集上传与扫描](./guides/datasets) · [目录来源与观测扫描](./guides/dataset-sources) · [受控存储位置与迁移](./guides/storage-locations) · [存储连接器](./guides/storage-connections) · [内容核验与严格读取](./guides/verified-content) · [只读站点 Agent](./guides/site-agents) · [媒体派生与执行边界](./guides/assets-media) · [视频派生媒体](./guides/video-derivatives) · [独立素材探测](./guides/media-probe)
- **异步任务与导入导出**：[异步任务](./guides/async-jobs) · [视频追踪作业](./guides/video-tracker-jobs) · [导出](./guides/export) · [预测导入](./guides/import)
- **模型、训练与治理**：[在线学习与模型训练](./guides/training-datasets) · [ML Backend](./guides/ml-backend) · [Inference 运行时](./guides/inference-runtime) · [WebSocket](./guides/websocket) · [系统设置](./guides/system-settings) · [审计归档](./guides/audit-archives) · [审计月报](./guides/audit-summary) · [BUG 反馈与截图附件](./guides/bug-reports)
- **全量路由**：[全部路由索引（自动生成）](./guides/_routes.generated)

## OpenAPI 静态契约与实时文档

仓库真值：`apps/api/openapi.snapshot.json`（CI 强校验一致；前端 `pnpm codegen` 生成 `apps/web/src/api/generated/`）。本地启动后端可访问 [Swagger UI](http://localhost:8000/docs)、[ReDoc](http://localhost:8000/redoc) 或 [live openapi.json](http://localhost:8000/openapi.json)。

下载：[openapi.json](../openapi.json) · [全屏 OpenAPI Reference](/api-reference.html)

<ApiReferenceFrame />
