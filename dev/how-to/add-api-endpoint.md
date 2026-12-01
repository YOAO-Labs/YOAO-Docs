---
title: 新增 API 端点
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-10-19
---

# How-to：新增 API 端点

以真实端点 `POST /auth/logout`（`apps/api/app/api/v1/auth.py::logout`、`app/services/identity_commands.py`、`tests/test_identity_command_contention.py`）说明分层边界与交付流程。

## 标准流程

1. 确定公开请求/响应、状态码、当前权限与业务不变量。
2. 路由仅做传输适配，应用层（`app/application/`）编排跨域操作，领域所有者持业务写入。
3. 在隔离 `test` 环境运行覆盖真实消费者行为的测试并实测调用。
4. 契约变更时刷新 OpenAPI 快照与前端生成类型。
5. 迁移前端 API wrapper 与调用方，更新文档并复核 diff。

## 1. 路由与权限

认证不等于授权：`get_current_user` 取主体后，项目/任务授权统一复用 `project_access` / `task_access`，不得另写角色矩阵或沿用旧预览 DTO 授权。

`logout`（`status_code=204`）通过 Identity 会话命令端口组合撤权、离线状态与审计，账号锁繁忙返 409（先锁后撤权）：

```mermaid
flowchart TD
  A[API 消费当前主体并转发原凭据] --> B[Identity 锁定并重验当前账号与 JWT]
  B --> C[持久撤销当前 JTI]
  C --> D[Identity 记录离线状态]
  D --> E[Audit 所有者记录业务事件]
  E --> F[共同提交撤权、状态和回执并返回 204]
```

返回 body 的端点模板：

```python
@router.post(
    "/widgets",
    response_model=WidgetOut,
    status_code=201,
    summary="创建 Widget",
    responses={400: {"description": "参数非法"}, 409: {"description": "重名冲突"}},
)
async def create_widget(
    payload: WidgetIn,
    user=Depends(current_user),
    db: AsyncSession = Depends(get_db),
):
    """业务规则：同一 owner 下重名冲突；触发权限校验。"""
    return await widget_service.create(db, payload, owner_id=user.id)
```

- 无 body 端点显式声明 `status_code=204`；显式声明 `response_model`、`summary` 与非默认 `responses`。
- `AuditService.log` 必须在 `commit` 前同事务写入。

## 2. 领域服务与跨存储边界

| 职责                   | 现有归属                            |
| ---------------------- | ----------------------------------- |
| HTTP 认证与传输适配    | `app/api/v1/auth.py`、`app/deps.py` |
| 账号状态与账号锁       | `IdentityCommandService`            |
| Token 黑名单与账号代际 | `app/core/token_blacklist.py`       |
| 业务审计               | `AuditService`                      |
| 跨域编排               | `app/application/`                  |

- 边界传 UUID、命令值与稳定引用，不传 `Request`/Celery 对象；新编排通常领域 `flush`、调用方统一 `commit`（迁移旧路径时保留既有提交与提交后派发时点）。
- 纯逻辑 helper 不接 `Request`/`db`；Token 黑名单在 `TTL <= 0` 时直接返回；**新增 Redis 客户端务必 `try/finally` 关闭**（Redis 写入不在 SQL 事务内，无跨存储原子性）。详见[后端分层](../concepts/backend-layers)与[任务锁](../concepts/task-locking)。

## 3. 测试、OpenAPI 生成与前端 Wrapper

```bash
# 隔离后端测试（覆盖正常路径、错误路径与副作用断言）
pnpm dev:worktree -- init --mode test
pnpm dev:worktree -- exec --mode test -- sh -c 'cd apps/api && .venv/bin/python -m pytest tests/test_identity_command_contention.py -q'

# 公开契约变更时刷新快照与前端生成客户端（apps/web/src/api/generated/ 不提交 Git）
pnpm openapi:export
pnpm openapi:check
pnpm codegen
```

- 后端快照变更后，`YOAO-Docs` 运行 `YOAO_REPO_PATH=... pnpm gen` 同步 `api/guides/_routes.generated.md`；WS/ML/训练/导出契约仍须各自验证。
- 前端业务副作用（清 `localStorage`、跳转）放在 `apps/web/src/api/*.ts` wrapper 中调用 `generated/sdk.gen`，组件不直接拼 URL（见[前后端契约边界](../concepts/api-schema-boundary)与 [ADR-0003](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0003-openapi-client-codegen.md)）。

```ts
import { authLogout } from "./generated/sdk.gen";

export async function logout(): Promise<void> {
  await authLogout();
  localStorage.removeItem("anno_token");
  window.location.assign("/login");
}
```

## 4. PR 检查清单

- [ ] `pnpm openapi:check` 通过且 `apps/api/openapi.snapshot.json` 已提交（有契约变化时同步 `YOAO-Docs` `pnpm gen`）
- [ ] 测试覆盖正常路径、错误路径、并发/权限与副作用断言，且在隔离环境实测通过
- [ ] 声明 `status_code` / `summary` / 非默认 `responses`；有副作用变更记录 `AuditService.log`
- [ ] `pnpm codegen`、`pnpm typecheck` 与 `git diff --check` 通过
- [ ] 如需暴露至 Python SDK / CLI，同步更新[Python SDK 参考](../sdk/python-client)
