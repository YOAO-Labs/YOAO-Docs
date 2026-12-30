---
title: 排查模型回流与路由
audience: [dev, ops]
type: how-to
status: stable
last_reviewed: 2026-10-19
---

# 排查模型回流与路由

模型训练成功但无法加载、发布或生成预标注时，先固定排查身份（项目/实验/尝试/候选/实例/部署/发布 ID 与代次），再沿平台 API 与后端边界分段定位（日志切勿含 Token 或签名 URL）。原理见[模型服务接入、路由与认证](../concepts/ml-backend-routing-and-auth)，用户流程见[模型回流与默认预标](/user-guide/online-learning/models)。

## 关键平台 API（前缀 `/api/v1`）

| 操作       | 端点                                                             | 预期观察                                                  |
| ---------- | ---------------------------------------------------------------- | --------------------------------------------------------- |
| 添加候选   | `POST /projects/{project_id}/trained-models`                     | 固定 `run_id`/`attempt_id`/权重与全部类别绑定             |
| 加载并试用 | `POST /projects/{project_id}/trained-models/{version_id}/deploy` | 指定 `registry_id`，部署转 `ready` 或保留失败原因         |
| 查询模型   | `GET /projects/{project_id}/trained-models/{version_id}`         | 返回候选与部署记录，按需签发样本图                        |
| 发布/回退  | `POST /projects/{project_id}/model-releases`                     | 校验模型+部署组合、`sample_confirmed` 与 `expected_generation` |
| 查看发布   | `GET /projects/{project_id}/model-releases`                      | 核对当前发布与历史（不以候选标记代发布状态）              |

## 按失败阶段定位

1. **候选注册被拒**：检查所选 `TrainingAttempt` 归属本项目、最佳权重与原生报告已核验、类别覆盖全部原生索引。回流资格由 `yoao.contracts.training.lineage`（`packages/python-sdk/contracts/training/lineage.py`）与平台服务判定（Ultralytics 检测可回流；LibreYOLO 仅 YOLO9 t/s/m/c 已核验原生权重；不含 YOLO9 e）。代码入口：`services/trained_models.py::register()`。
2. **服务不可选或认证失败**：核对实例在项目中启用、认证为 `token`（长度 ≥32 且与插件端 `YOAO_PLUGIN_TOKEN_FILE` 一致，不可选 `none`）、健康态 `connected`。普通 `/health` 公开，`/setup`、`/predict` 与 `/managed-models` 均校验同一 Bearer 令牌。入口：`/api/v1/admin/ml-integrations/registry/{id}/health`、`apps/api/app/core/master_key.py`、`yoao_plugin_sdk.inference.runtime.plugin_service`。
3. **安装或固定样本试用失败**：`services/trained_models.py::install_and_trial()` 先调 Backend `POST /managed-models` 核对收据，再向 `POST /predict` 发 `trained:{version_id}` + `frozen_model_ref` 验证原冻结图与 `meta.trained_model`/`native_class_index`。检查下载 URL 从 Backend 网络可达、权重 SHA 与类别序一致、框架版本兼容。协议见[受控模型部署协议](/plugins/protocols/inference-v2#_12-受控自训模型部署协议-managed-models)，Backend 实现见 [Ultralytics YOLO 插件](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference/ultralytics-yolo) `managed_models.py`。
4. **试用成功但无法发布**：核对同一模型与 `ready` 部署、`sample_confirmed=true` 与最新 `expected_generation`；发布前会重读目标实例收据，权重丢失或认证漂移仍阻断发布。
5. **发布后未进预期实例**：发布/回退仅影响后续新建任务（旧任务冻结入队时版本）。区分路由模式：`off` 走 legacy、`observe` 仅影子、`enforce` 才走路由租约；受控模型固定到指定实例不静默回退；GPU 仲裁独立于访问 Token。检查 `trained_models.py::{resolve_reference,assert_routable_backend}`、`services/ml_routing/` 及工作台显示阈值。

## 修改后的验证范围

| 改动边界             | 聚焦测试                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------- |
| 注册、部署与发布     | `apps/api/tests/test_trained_models.py`                                                         |
| 根密钥与凭据加密     | `apps/api/tests/test_inference_plugin_credential_encryption.py`                                 |
| Backend 安装与恢复   | YOLO 插件 `tests/test_managed_models.py`、`test_sample_evaluations.py`                          |
| 回流资格             | `packages/python-sdk/tests/contracts/training/test_lineage.py`                          |
| 前端入口与类别绑定   | `apps/web/src/pages/Projects/ProjectModelsPanel.test.tsx`                                       |

集成测试走[独立测试数据库](../testing)；执行器与服务升级见[受控训练执行器部署](/ops/deploy/docker-compose#_8-5-受控训练执行器-training-executor)与[本机 ML 服务维护](/ops/deploy/ml-backend-maintenance)。
