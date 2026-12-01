---
audience: [project_admin, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# 项目模板库（Project Templates）

> 适用角色：项目管理员 / 超级管理员

项目模板（`/project-templates`）用于跨项目、跨组织标准化复用项目配置。简单一次性复用直接用[从已有项目复制配置](./index.md#从已有项目复制配置)；需要持续沉淀、统计复用次数或跨组织共享时建模板。

## 作用域与权限

| 作用域 | 创建权限 | 可见与使用 | 编辑 / 删除 |
| --- | --- | --- | --- |
| `private`（默认） | 项目管理员 / 超管 | 仅创建者 | 创建者 / 超管 |
| `organization` | 同组织项目管理员 / 超管 | 同组织成员 | 创建者 / 超管 |
| `public` | **仅超级管理员** | 全平台 | 超管 |

- **克隆**：项目管理员/超管可将任意可见模板克隆为个人 `private` 副本后再改。
- **删除**：删除已被使用（`usage_count > 0`）的模板仅二次确认、不阻拦，不影响已创建的项目。

## 应用模板与 Deepcopy 规则

- **完全解耦**：通过 Web 或 SDK/CLI（`projects.create(name, template_id=...)` / `yoao projects create --template ...`）应用时，服务端将白名单字段（`CLONEABLE_PROJECT_FIELDS`：`type_key`/`data_type`/`tool_bindings`/`ai_enabled`/`label_config`/`sampling`/`rendering_config`/`iou_dedup_threshold` 等）deepcopy 到新项目，**不复制运行时数据**（数据集/任务/标注/成员/批次）。
- 后续修改模板**不会回流**到已建项目；模板不维护版本历史，追溯看审计日志。

## 标注指引字段 {#标注指引字段}

- 模板仅保存 `annotation_guide` 的 **Markdown 文本**，**不存储 `guide_assets`（指引图片）**（避免跨实例/跨组织 storage key 泄漏与权限失配）。
- 应用模板后须在新项目的「标注指引」重新上传图片；若需要连同已核验示例图一并复制，请改用[从已有项目复制配置](./index.md#从已有项目复制配置)并勾选「同时复制标注指引」。

## 公共模板治理（超管） {#公共模板治理}

- **升级门禁**：`scope=public` 仅超级管理员可创建或由已有模板升级（非超管提交返回 `403`）。推荐先以 `private` / `organization` 灰度验证，再由超管统一按 `[场景]-[版本号]` 命名升级发布。
- **不绑定具体模型服务**：公共模板可预填 `ai_enabled` 标志，但**不包含 `ml_backend_id` 或 `ai_model` 字段**；应用模板建项目后须按项目单独从全局注册表启用模型服务，见[启用模型服务](./ml-backends)。
