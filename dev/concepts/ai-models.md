---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# AI 模型集成

平台核心零 PyTorch / 模型源码，所有官方推理与训练插件维护于 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins)。协议契约见[Inference Protocol v2](/plugins/protocols/inference-v2)，路由与托管认证细节见[模型服务接入、路由与认证](./ml-backend-routing-and-auth)。

## 0. 官方推理插件目录 {#0-backend-名录}

| 插件 | 默认端口 | 接入方式 | 核心任务与特性 | 文档 |
| :--- | :--- | :--- | :--- | :--- |
| `grounded-sam2` | `8001` | 插件市场（容器 / `uv`）/ 直连 | 开放词汇检测、交互分割、视频跟踪 | [Grounded-SAM2](/plugins/official/inference/grounded-sam2) |
| `sam3` | `8002` | 插件市场（容器 / `uv`）/ 直连 | PCS 检测分割、交互分割、PVS 视频跟踪 | [SAM3](/plugins/official/inference/sam3) |
| `ultralytics-yolo` | `8003` | 插件市场（容器 / `uv`）/ 直连 | Ultralytics 8.4 多任务推理与自训模型回流 | [Ultralytics YOLO](/plugins/official/inference/ultralytics-yolo) |
| `onnxtools` | `8004` | 插件市场（容器 / `uv`）/ 直连 | 两阶段车辆检测与 13+11 属性分类（`atom`/`composite`） | [ONNXTools](/plugins/official/inference/onnxtools) |
| `rapidocr` | `8005` | 插件市场（`uv` 源码）/ 直连 | PP-OCRv5/v6 原子检测/方向校正与识别（`atom`/`composite`，官方不提供容器模式） | [RapidOCR](/plugins/official/inference/rapidocr) |
| `libreyolo` | `8000` | 插件市场（容器 / `uv`）/ 直连 | 原生 YOLOv9 检测与 `libreyolo` 自训模型回流 | [LibreYOLO](/plugins/official/inference/libreyolo) |

## 1. 统一插件接入、ABI 隔离与权重边界

- **统一插件接入（[ADR-0221](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0221-plugin-only-inference-registration.md)）**：团队版与个人版均通过插件市场受管安装（容器按 `@sha256:` 不可变摘要审批，或统一 `uv` 源码快照安装/更新/离线迁移）或直连插件注册接入推理服务（校验服务身份与插件清单，不再使用静态 `docker-compose.ml-*.yml` 或环境变量同步 `registry_ingress`）。
- **ABI 隔离**：Grounded-SAM2（Python 3.10 / CUDA 12.1）与 SAM3（Python 3.12 / CUDA 12.8）须在独立容器或隔离 `uv` 虚拟环境中运行；本机与 SSH 远端节点的部署器、部署任务和节点状态统一通过插件部署管理界面与 `/api/v1/admin/plugin-deployments/*` 运维。
- **双 LRU 池**：单容器内图像与视频模型分驻独立 LRU 池并共享冷构建锁；GPU 卸载须同时清空图像池、视频池与 Embedding 缓存且在 builder/borrower/常驻全归零后才减账。
- **权重准备**：Grounded-SAM2 / SAM3 权重挂载至 `/app/checkpoints`，启动不联网下载、不自动接受 gated 许可，由管理员按版本清单核验 SHA-256 与许可证。
- **Prompt 路由与编排**：`point` / `bbox` 直进 SAM2 `image_predictor`，`text` 先 GroundingDINO 再 SAM，统一返回归一化 `polygonlabels`。多阶段编排（[ADR-0043](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0043-staged-preannotation-pipeline.md)）仅允许 `atom` 作下游 stage，`composite` 适合单阶段开箱使用。

## 2. SAM 2 Image Embedding 缓存与观测

同图反复点击时 `set_image()`（≈1.5s）是热点；DINO 因每次 caption 不同不缓存。

- **Cache Key**：`sha1(url_path + "|" + sam_variant)`（`url_path` 经 `urlsplit` 剥离 presigned query string，跨 TTL 仍命中）。命中时直接写回 `SAM2ImagePredictor` 的 `_features`/`_orig_hw`/`_is_image_set`/`_is_batch`（GPU tensor 存引用，升级上游 submodule 后须跑 5-clicks 验收，禁 `--remote` 自动追踪）。
- **显存预算（`EMBEDDING_CACHE_SIZE`）**：`tiny` ≈4 MB×16、`small` ≈8 MB×16、`base_plus` ≈16 MB×16、`large` ≈24 MB×8（8 GB 卡建议 16，24 GB 建议 32，40 GB 建议 64；`large` 切勿设 ≥64 防 OOM）。
- **观测端点与指标**：`GET /metrics`（Prometheus）与 `GET /cache/stats`。关键指标：`embedding_cache_{hits,misses}_total{prompt_type}`、`embedding_cache_size`、`inference_latency_seconds{prompt_type,cache}`（buckets `[0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0]`）；交互流量稳定后 `prompt_type=point` 期望命中率 ≥70%。

```promql
sum by (prompt_type) (rate(embedding_cache_hits_total[5m]))
  / (sum by (prompt_type) (rate(embedding_cache_hits_total[5m])) + sum by (prompt_type) (rate(embedding_cache_misses_total[5m])))
histogram_quantile(0.95, sum by (le, cache) (rate(inference_latency_seconds_bucket[5m])))
```

## 3. `max_concurrency` 并发限速

`ml_backend_registry.extra_params.max_concurrency`（默认 `4`，UI 注册表可配 `1–32`）限制单实例并发 `/predict`：

- `apps/inference/src/yoao_inference/backend_transport.py` 按当前 event loop 缓存 `backend_id → Semaphore`（随 loop 退出回收）；`ML_BACKEND_ROUTER_MODE=enforce` 时叠加 Redis route lease 实现跨 API/Worker 实例级上限。
- **修改生效方式**：因活跃 loop 缓存了原信号量，调整 `max_concurrency` 后须重启 `api` 与相关 `celery-worker`。

## 4. 能力协商与模态派生

实现位于 `apps/inference/src/yoao_inference/capabilities.py` 与 `apps/api/app/services/ml_backend.py::check_health`：

- `check_health` 探完 `/health` 后 best-effort 探 `/setup`，将 `extract_capabilities()` 结果写入 `health_meta["capabilities"]`（`is_interactive`、`supported_prompts`、`supported_trackers`、`supported_text_outputs`、`supported_geometric_outputs`、`modalities`）并同步回写 `backend.is_interactive`（不再由表单手填；探测失败 fail-open）。
- **模态派生（`derive_modalities`）**：`supported_prompts` 非空 → `image`；`supported_trackers` 非空 → `video`。
- **绑定校验与 UI 契约**：`PATCH /projects/{id}` 实时探 `/setup` 核对模态与项目 `data_type`，不兼容返回 `422`（探测失败 fail-open，留至 `/predict` 暴露）。插件清单声明的 `ui_modes` 受实际执行能力约束；交互参数 Schema 中的 `x-ui` 展示提示与服务池能力指纹隔离（不影响池成员等价性）；插件品牌图标经内容寻址存储托管并以 `icon_url` 交付渲染。
