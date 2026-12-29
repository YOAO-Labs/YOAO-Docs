---
title: Python SDK / CLI 快速上手
audience: [dev]
type: tutorial
status: beta
last_reviewed: 2026-12-29
---

# Python SDK / CLI 快速上手

> **版本与稳定性**：SDK、CLI 与 TUI 共用独立于平台的 SemVer（当前 `0.21.0`，目标平台基线 `0.26.2`）；`yoao --version` 输出 `yoao <sdk>@platform<target>`（仅表示已对账的平台基线，非跨版本兼容承诺）。公开 API 以[Python SDK 参考](./python-client)为准；REST 清单当前已覆盖 **600** 项公开接口（另有 **15** 项执行器内部训练协议排除，最新覆盖状态以离线命令 `yoao capabilities --json` 为准）。

## 安装与凭据

要求 Python >= 3.10。直接从 PyPI 安装并按需选择 extras（离线或自建环境也可改为指向本地校验后的 wheel/wheelhouse 路径；不要把 `yoao-plugin-sdk` 当成平台 SDK）：

```bash
python -m pip install yoao-sdk              # 仅 Python API 与五组便携协议契约
python -m pip install 'yoao-sdk[cli]'       # 含 yoao CLI
python -m pip install 'yoao-sdk[tui]'       # 含 TUI 面板
python -m pip install 'yoao-sdk[plugins]'   # 含本机插件部署与训练器命令
python -m pip install 'yoao-sdk[protocol]'  # 含 FastAPI / cryptography / PyJWT 协议运行时
```

核心包仅依赖 `httpx` 与 `pydantic`（Python 3.10 额外引入纯 Python `tomli`），同时内置五组便携协议契约（`yoao_task_contract`、`yoao_lifecycle_contract`、`yoao_inference_contract`、`yoao_protocol_v2`、`yoao_training_contract`，并保留 `training_contract` 兼容别名）。

认证统一使用 `Authorization: Bearer <token>`（接受 `ak_` API Key 或 JWT）。凭据解析优先级：显式参数 → 环境变量 `YOAO_BASE_URL` / `YOAO_API_KEY` → `~/.config/yoao/config.toml`（权限 `0600`）。

```python
from yoao import __platform_target_version__, __version__
print(__version__, __platform_target_version__)
```

## 路径 A：CLI 端到端

```bash
# 登录（先 GET 验通再原子写 ~/.config/yoao/config.toml，省略 --api-key 交互隐藏输入）
yoao login --url http://localhost:8000 --api-key ak_...

# 创建数据集 → 上传（目录递归并行上传；ZIP 整包加 --zip）
yoao datasets create --name demo-ds
yoao datasets upload <dataset-id> ./imgs

# 创建项目并关联（大数据集异步建任务时自动等待完成）
yoao projects create --name demo --type image     # image|video|lidar
yoao datasets link <dataset-id> <project-id>

# 创建批次、加成员并导出下载
yoao batches create <project-id> --name round-1 --dataset-id <dataset-id>
yoao members add <project-id> --user-id <user-id> --role annotator
yoao export project <project-id> --target native_json --out ./export.zip
```

脚本化加 `--json`（裸 JSON stdout、非 0 退出码表示失败），破坏性命令在 JSON 模式须显式 `--yes`；机器结构化错误用根选项 `--error-format json`。详见[CLI 参考](./cli)与[Agent 接入与操作](./agents)。

## 路径 B：Python 端到端

```python
from yoao import Client

with Client(base_url="http://localhost:8000", api_key="ak_...") as client:
    dataset = client.datasets.create(name="demo-ds", data_type="image")
    client.datasets.upload_files(dataset.id, ["./imgs/a.jpg", "./imgs/b.jpg"])

    project = client.projects.create(name="demo", data_type="image")
    link = client.datasets.link_project(dataset.id, project.id)
    if link.async_job_id is not None:
        client.jobs.wait(link.async_job_id)

    client.batches.create(project.id, "round-1", dataset_id=dataset.id)
    job_id = client.exports.create(project.id, targets=["native_json"])
    job = client.exports.wait(job_id, timeout=600)
    client.exports.download(job, "./export.zip")
```

响应模型使用 `extra="allow"` 容忍服务端新增字段；异常层级见[Python SDK 参考](./python-client)。

## 延伸入口

- **在线学习**：`client.task_datasets` / `client.training_datasets` / `client.training_runs`（注意训练请求中 `dataset_id` 指**冻结训练版本 UUID**，非上传素材数据集 ID），见[冻结数据并提交训练](./cookbook#_6-冻结数据并提交训练)与[学习命令](./cli#yoao-learning)。
- **离线发现**：`yoao capabilities --status covered --json` / `yoao describe learning.runs.create --json`，见[Agent 接入与操作](./agents)。
- **分域指南**：[Data Explorer](./data-explorer) · [通知、反馈与预标注](./workflows) · [项目、批次与数据运维](./project-workflows) · [任务工作流](./task-workflows) · [讨论与质量处理](./annotation-quality) · [账户与运维](./account-and-operations) · [公开事件流](./streams) · [TUI 监控面板](./tui) · [Cookbook](./cookbook)
