---
title: 从零编写兼容 HTTP 后端
audience: [dev]
type: tutorial
status: stable
last_reviewed: 2026-11-27
---

# 从零编写兼容 HTTP 后端

已有符合 [Inference Protocol v2](./inference-v2) 的服务可直接从[直连注册](#direct-registration)开始；若要使用作者 SDK（`yoao-plugin-sdk[inference]`，含脚手架、`dev`、`check`、`--qualify-local` 与 OCI 打包）快速构建 Python 检测插件，请先按[快速开发推理插件](../sdk/inference-quickstart)完成本地验证。

## 直连档：注册 HTTP 服务并预测 {#direct-registration}

1. **绑定可达接口**：`yoao-plugin dev` 固定监听 `127.0.0.1`（全局注册表拒绝环回地址）。直连部署改用 `serve` 绑定平台 API、Inference owner 与执行 worker 可达的私网地址或内部容器 DNS（跨不可信网络用 HTTPS）。
2. **放行平台图片主机**：项目任务传短期签名 URL，`DetectionConfig.allowed_image_hosts` 默认为空。向管理员获取签名使用的对象存储主机名（仅主机，无协议 / 端口 / 路径），显式加入白名单，切勿改写签名 URL 或给模型 S3 密钥：

   ```bash
   yoao-plugin build my-detector
   python -m pip install --no-deps --force-reinstall my-detector/dist/*.whl
   my-color-region-plugin serve --device cpu --token-file ./token \
     --host "$PRIVATE_BIND_IP" --port 8000 --image-host "$STORAGE_HOSTNAME"
   ```

3. **超管注册并启用全局池**：在「模型市场 → 注册管理 → 实例」填入可达 URL 与**手动 Token**（服务端 token 文件值，非平台 API Key），保存后执行健康检查确认 `/setup` 模型目录正常，再于「服务池」确认启用（池未启用时项目绑定返回 `409 ml_backend_pool_not_enabled`）。
   - 若服务池使用 `enforce` 路由：服务须采用同代 `yoao-protocol-v2` wheel，启动时注入 `ROUTE_REGISTRY_ID` 与 `YOAO_PLUGIN_TOKEN_FILE`（路由控制端点复用同一单一插件令牌），并由运维完成[路由连续性绑定](/api/guides/inference-runtime#route-continuity)。
4. **项目负责人启用并验证**：在「项目设置 → 模型服务」启用该服务池，调用 `POST /api/v1/projects/{project_id}/ml-backends/{backend_id}/predict-test?task_id={task_id}`（传**实例 ID** 非池 ID）核对返回框，再执行[项目预标注](/user-guide/projects/ai-preannotate)。

> **直连边界**：手动 Token 不授予平台启停外部进程权力，也不产生镜像来源、GPU 驻留或签名准入证明。详见[模型服务接入、路由与认证](/dev/concepts/ml-backend-routing-and-auth)。

## 安装档：交付供平台管理的制品 {#managed-installation}

受管容器镜像的离线锁定构建命令见[CLI 检查与镜像打包](../sdk/cli-and-packaging#oci-容器构建与上线规范)（基础镜像固定 `@sha256:...`、完整 `--wheelhouse` 与 `--requirements-lock`、可写数据目录 `/var/lib/aap-inference`）。管理员按[安装推理插件](/plugins/manage/inference-install#可安装推理插件)审核制品与资格。

- **终止排空**：CPU 实例退役走认证 `/lifecycle/terminal-drain`（绑定 registry ID 与当前 boot）；GPU 实例走 `/lifecycle/terminal-drain-signed`（另需平台签发 GPU DRAIN 许可），两者均等待真实模型借用与构建退出后卸载。

## Step 1：跑通 echo 示例

> 以下 echo 与 OCR 片段仅作协议教学，权威字段定义见 [Inference Protocol v2](./inference-v2)。前提：Python `>=3.10` 且本地平台已跑通（见[本地开发](/dev/tutorials/local-dev)）。

echo 示例位于 `examples/ml-backend/echo-ml-backend/`（仅依赖 `fastapi` + `pydantic`），对任意输入返回固定 demo bbox：

```bash
cd examples/ml-backend/echo-ml-backend
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
./test.sh   # 期望 /health /setup /predict 全部 200
```

::: details Echo backend 完整源码

<!-- snippet:examples/ml-backend/echo-ml-backend/main.py -->

```python
"""Echo ML backend — 协议 v2.1 参考实现（最小可跑版）。

满足 ml-backend-protocol 的 4 个端点：/health、/setup、/versions、/predict。
所有 /predict 输出固定的 demo bbox，让平台端到端链路可以直接走通。
真实 backend 的 inference 替换到 predict() 内部即可。

零外部依赖（仅 fastapi + pydantic），整目录可直接拷走当 starter。
字段语义以 docs-site/dev/reference/ml-backend-protocol.md 为准。
"""

from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI()

MODEL_VERSION = "echo-v1"


class TaskItem(BaseModel):
    id: str
    file_path: str


class PredictRequest(BaseModel):
    tasks: list[TaskItem]


@app.get("/health")
async def health():
    return {"ok": True}


@app.get("/setup")
async def setup():
    return {
        "name": "echo-backend",
        "version": "0.1.0",
        "protocol_version": "2.1",
        "task_contract_revision": 1,
        "compat_protocol_versions": ["2.0"],
        "model_version": MODEL_VERSION,
        "is_interactive": False,
        "labels": ["demo"],
        "models": [
            {
                "id": "echo-detect",
                "display_name": "Echo 固定框 demo",
                "task": "detect",
                "supported_prompts": ["none"],
                "supported_geometric_outputs": ["bbox"],
            }
        ],
    }


@app.get("/versions")
async def versions():
    return {"versions": [MODEL_VERSION]}


@app.post("/predict")
async def predict(req: PredictRequest):
    results = []
    for t in req.tasks:
        results.append(
            {
                "task": t.id,
                "result": [
                    {
                        "type": "rectanglelabels",
                        "value": {
                            "x": 0.1,
                            "y": 0.1,
                            "width": 0.2,
                            "height": 0.2,
                            "rectanglelabels": ["demo"],
                        },
                        "score": 0.5,
                    }
                ],
                "score": 0.5,
                "model_version": MODEL_VERSION,
                "inference_time_ms": 1,
                "cache_hit": True,
                "model_load_ms": 0,
            }
        )
    return {"results": results}
```

<!-- /snippet -->

:::

## Step 2：理解三端点契约

打开 `main.py`。这里的 echo 实现三个接入端点；各端点的必需条件与字段以协议为准。

| 端点            | 一句话职责                                               | 协议章节  |
| --------------- | -------------------------------------------------------- | --------- |
| `GET /health`   | 返回 200 = 在线（平台只看状态码）                        | §1        |
| `GET /setup`    | 自描述能力：协议版本、模型目录、支持的 prompt / 几何输出 | §4 / §4.1 |
| `POST /predict` | 接 `tasks[]`，逐 task 回 `result[]` 标注数组             | §2 / §3   |

`/versions` 是可选的。三个关键认知：

- **`/setup` 是能力的唯一真相源**：前端哪些 AI 工具可用、参数面板长什么样，全部由 `/setup` 返回体决定。echo 声明了 `protocol_version: "2.1"`、一条 `models[]` 目录条目（`task: "detect"`、`supported_prompts: ["none"]` 表示纯批量）。
- **`/predict` 的 `result[]` 是 Label Studio 风格标注数组**：`type` + `value`（坐标兼容 `[0,1]` 与 `[0,100]` 百分比），见协议 §3。
- **用契约测试核对字段**：先检查后端实际请求与响应，再在平台测试连接和预测。仅健康检查通过不能证明结果格式正确。

## Step 3：把 echo 改造成 OCR backend

下面以「PaddleOCR 文本检测 + 识别」为例，展示从 echo 改出真实 backend 的三个关键改造点。完整思路同样适用于任何检测 / 分割模型。

### 3.1 模型加载

echo 没有模型；真实 backend 在模块级（或 lifespan 启动钩子）加载一次、全程复用，绝不在 `predict()` 里逐请求加载：

```python
from paddleocr import PaddleOCR

# 启动时加载一次; 大模型建议放 FastAPI lifespan 钩子或惰性加载
ocr = PaddleOCR(use_angle_cls=True, lang="ch")
```

`/predict` 收到的 `file_path` 通常是平台签发的 presigned URL，先下载再推理：

```python
import httpx

async def _fetch_image(file_path: str) -> bytes:
    if file_path.startswith("http"):
        async with httpx.AsyncClient() as client:
            resp = await client.get(file_path, timeout=30)
            resp.raise_for_status()
            return resp.content
    with open(file_path, "rb") as f:  # 本地路径调试用
        return f.read()
```

### 3.2 `/setup` 能力声明

把 echo 的 detection 条目换成 OCR 条目——`task: "ocr"` 与 `output_attribute_types: ["text"]` 告诉平台「这个模型输出几何 + 文本属性」（受控词表见协议 §4.1.3 / §4.1.8）：

```python
@app.get("/setup")
async def setup():
    return {
        "name": "my-ocr-backend",
        "version": "0.1.0",
        "protocol_version": "2.1",
        "compat_protocol_versions": ["2.0"],
        "model_version": "paddleocr-2.x",
        "is_interactive": False,
        "models": [
            {
                "id": "ppocr",
                "display_name": "PaddleOCR 文本检测+识别",
                "task": "ocr",
                "supported_prompts": ["none"],
                "supported_geometric_outputs": ["polygon"],
                "output_attribute_types": ["text"],
            }
        ],
    }
```

### 3.3 `/predict`：真实推理 + `attributes.text`

OCR 的输出约定（协议 §4.1.8）：几何走 `value.points`，识别文本写在 result 条目顶层的 `attributes.text`，采纳后由平台落到 annotation attributes：

```python
@app.post("/predict")
async def predict(req: PredictRequest):
    results = []
    for t in req.tasks:
        image = await _fetch_image(t.file_path)
        shapes = []
        for box, (text, conf) in run_ocr(ocr, image):  # 你的推理封装
            shapes.append(
                {
                    "type": "polygonlabels",
                    "value": {"points": box, "polygonlabels": ["text"]},
                    "score": conf,
                    "attributes": {"text": text},   # OCR 文本 → annotation.attributes
                }
            )
        results.append({"task": t.id, "result": shapes, "model_version": "paddleocr-2.x"})
    return {"results": results}
```

完成自己的图像读取、模型推理封装和安全检查后，才能形成可用的 OCR backend；上面的片段本身不是完整实现。固定 demo 输出可对照 `examples/ml-backend/mock-v2-backend/` 的 `ppocr` 条目与 `_demo_shapes("ocr")`。

> 建议同步给自己的 backend 写 contract tests（fastapi `TestClient` 即可，无需起服务），两个示例目录下的 `tests/test_contract.py` 可直接当模板抄。

## Step 4：进阶——多模型目录、variants、warmup 与共享库

单模型骨架跑通后，按需取用 v2.1 的进阶能力，**完整形态参考 mock-v2 示例**：

- **多模型目录**：一个 backend 暴露 N 个 model（`/setup.models[]`），如 YOLO 的 det/seg/pose/obb 四条目（协议 §4.1）。
- **模型变体**：`supported_variants` 多轴声明 + `default_variants` 默认组合 + `variant_combinations` 非笛卡尔积过滤；`/predict` 经 `context.model_variants` 热切换（协议 §2.2 / §4.1.6）。
- **预热与运行时观测**：`/setup.warmup_endpoint: true` + `POST /warmup`；`/predict` 响应带 `cache_hit` / `model_load_ms`，前端据此区分「加载中」与「推理中」（协议 §4.2 / §4.4）。
- **标准错误形态**：非法 variant → 422 `variant_not_supported`；权重缺失 / 显存不可服务 → 503 `model_unavailable` + `Retry-After`（协议 §6）。

**生产建议**：按[制品获取说明](/dev/concepts/module-deployment#plugin-candidate-artifacts)核验与宿主匹配的 `yoao-protocol-v2`，从 `yoao_protocol_v2` 导入请求、响应、标准错误与词表。可参考[官方 YOLO 插件](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference/yolo)的服务组织方式；安装与构建请使用候选修订自带的说明，而非其他版本的 README。

本教程的 OCR 主题，真实推理参考 [RapidOCR 插件](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference/rapidocr)：它把 RapidOCR 的 det→cls→rec 拆为**原子能力 + 端到端 composite** 三个 model（`ocr-det` / `ocr-rec` / `ocr-e2e`），并输出 `attributes.text` / `orientation` / `language` 富属性（协议 §4.1.8）。

## Step 5：连接平台

按[直连注册](#direct-registration)部署、注册、启用并触发推理。echo 示例不要求认证，**仅限隔离的协议教学环境**可选 None；固定 demo 框不能用于验证真实模型。项目绑定细节见[启用模型服务](/user-guide/projects/ml-backends)，超管操作见[模型服务注册](/user-guide/superadmin/ml-backend-registry)。

## 接入 checklist {#integration-checklist}

- [ ] `/health` 返回 200
- [ ] `/setup` 声明 `protocol_version: "2.1"` 与 `compat_protocol_versions: ["2.0"]`
- [ ] `/predict` 批量 schema 与[批量预测合同](./inference-v2#_2-1-批量预测-同步)对齐，至少回填 `task` + `result`
- [ ] 如声明 `is_interactive=True`，`/predict` 也接受[交互请求](./inference-v2#_2-2-交互式预测)
- [ ] `/predict.context.model_variants` 支持通用 axis dict；旧字段仅作为兼容期 normalize
- [ ] `/setup.params` 给阈值/数量/简化容差等字段标 `x-platform-role`
- [ ] 每条 result 的 `type` 与项目类型匹配（image-det 项目至少要有 `rectanglelabels`）
- [ ] 非法 variant 返回 422；模型暂不可用返回 503 + `Retry-After`（见[错误响应](./inference-v2#_6-错误响应约定)）
- [ ] 在当前部署的推理请求时限内返回结果；先运行[协议验证](./inference-v2#协议验证)，再用实际平台注册和预测核对端到端结果。

## 下一步

- 排障：[ML Backend 不可用 runbook](/ops/runbooks/ml-backend-down)
