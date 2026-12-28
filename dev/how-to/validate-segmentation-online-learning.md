---
title: 实例分割在线学习验收
audience: [dev, ops]
type: how-to
status: stable
last_reviewed: 2026-10-22
---

# 实例分割在线学习验收

按四段独立验收并分别留存证据：人工回流、原生 CPU/字体契约、GPU 故障恢复、受控模型生命周期与 GPU 仲裁。小样本成功不替代目标部署资格。

## 1. 准备开发夹具

在确认浏览器、API、Worker 与训练执行器属同一环境后运行：

```bash
cd apps/api
PYTHONPATH=. uv run python scripts/seed.py --profile online-training
```

在「COCO8 在线训练（dev）」生成 8 张已审核图、30 检测框与 30 原图实例 RLE（官方 4 train / 4 val 划分，检测与分割各独立初始版本；默认账号 `pm`/`qa`/`anno`，密码 `123456`；不自动建实验或启策略）。离线与缓存选项见[准备 COCO8 检测夹具](../tutorials/local-dev#_2-准备-coco8-检测夹具)。

## 2. 原生 CPU 固定批大小与离线字体

独立 Python 3.12 环境锁定依赖：Ultralytics `8.4.183`、Torch `2.14.1`、TorchVision `0.29.1`、LibreYOLO `1.6.0`（镜像用 `+cu132`）及 `yoao-task-contract`、`yoao-training-contract`、`pytest`。Ubuntu 24.04 预装系统依赖与离线字体：

```bash
sudo apt-get install libgl1 libglib2.0-0 fonts-dejavu-core fonts-noto-cjk
```

默认使用 `/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf` 与 `/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc`（其他路径可通过 `YOAO_ULTRALYTICS_ASCII_FONT` / `YOAO_ULTRALYTICS_UNICODE_FONT` 指定）。在断网环境运行：

```bash
cd apps/training-executor
export YOLO_CONFIG_DIR="$(mktemp -d)"
trap 'rm -rf "$YOLO_CONFIG_DIR"' EXIT
YOLO_OFFLINE=1 YOLO_AUTOINSTALL=0 \
  python -m pytest -q tests/test_ultralytics_native_contract.py \
  tests/test_training_evaluation_native.py
```

验证 `shape` 与 `形状` 离线字体渲染，以及首轮 OOM 不重试且新训练/恢复保持 batch 4（非 CUDA 容量测试）。单独验收权重初始化与受控 RLE 回流（需本地 `yolo11n-seg.pt` 与预装 `yolo-backend`）：

```bash
YOLO_OFFLINE=1 YOLO_AUTOINSTALL=0 PYTHONPATH=. \
  python tools/qualify_segmentation_initialization.py --model yolo11n-seg --base "$YOLO11N_SEG_WEIGHTS"
YOLO_OFFLINE=1 YOLO_AUTOINSTALL=0 PYTHONPATH=. \
  python tools/qualify_instance_rle.py --model yolo11n-seg --base "$YOLO11N_SEG_WEIGHTS"
```

## 3. 人工验收：首轮训练与修正回流

### 第一轮（基线闭环）

1. `pm` 登录「训练数据」切至「图片实例分割」，打开「COCO8 实例分割初始数据（原生 RLE · 4 train / 4 val）」（8 图、80 类、30 实例），预览 train/val 原图与实例掩膜，核对下载包内含 `manifest.json` 与逐图 RLE JSON。
2. 新建实验：Ultralytics `yolo11n-seg`、保留 80 类原序、`epochs=3` / `batch=1` / `imgsz=640` / `seed=42`（更低分辨率须重检 tiny 目标）。训练成功后记录 run/attempt ID、镜像身份与 `best.pt` SHA-256。
3. 在「模型与发布」添加分割候选，于指定 YOLO 实例「加载并试用」，确认原尺寸实例掩膜正常后发布；发起分割预标注、采纳并用画笔修存，确认与检测任务代次互不干扰。
4. 扩展模型（含 YOLO26 分割 L1/语义损失、从头/预训练/候选初始化、「评估训练集」）按组合分别留证；逐样本评估须固定验证版本、类别、阈值并同时看 TP/FP/FN 与 Dice。

### 第二轮（人工修正回流与自动训练）

1. `anno` 打开训练分区图片（如 `000000000009.jpg`），点「继续编辑」实际修改实例像素后提交，`qa` 审核通过（仅原样保存不计有效变化）。
2. `pm` 基于第一轮分割版本建子版本（继承划分），确认仅训练标注变化且旧版本不变；新建实验以第一轮同规格候选初始化，训练成功后人工对比发布（不自动替换）。
3. 验收自动训练：设变化门槛 `1`、间隔 `1` 分钟、冷却 `0` 并启用；再改一次训练分区并审核，核验仅建一次实验，修改验证分区或重复检查不误触发；完成后关闭策略。
4. 主动学习需另导入真实未标注图片验收（本夹具 8 图均已入历史训练池）。

## 4. 训练 GPU 故障与恢复

在目标部署使用专用项目、专用执行器、固定 GPU UUID、镜像 digest 与持久 `/state` 逐项验证（通过 `GET /api/v1/projects/{pid}/training-runs/{rid}/recovery` 查状态、`POST .../{rid}/resume` 续训；**失联不等于进程退出，严禁手删 lease/锁/状态目录强行恢复**）：

| 场景                 | 操作                                                               | 通过条件                                                         |
| -------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| 正常停止再续训       | `0 < checkpoint_epoch < epochs` 时停止，确认旧进程退出后点续训     | 同 run 新 attempt，检查点摘要/归属匹配，`start_epoch` 与优化器延续 |
| 执行器被 SIGKILL     | 检查点持久化后对专用执行器发 SIGKILL，同 `/state` 重启             | 旧 GPU 锁释放后才许新尝试，不重复领取                            |
| 心跳/API 网络中断    | 专用代理阻断执行器→API 流量后恢复                                  | 标失联、未确认退出时拒绝续训，恢复后无并行重复执行               |
| 检查点/产物上传中断  | 阻断对象上传链路后恢复                                             | 重试不重复登记产物，摘要一致后才回传                             |
| 损坏或身份不兼容     | 篡改验收副本检查点或执行器兼容身份后请求恢复                       | 明确拒绝，不回退随机初始化或他实验检查点                         |
| 尚无可续中间检查点   | 首轮未完或已达目标轮数时请求恢复                                   | 明确返回不可续原因                                               |
| 候选初始化后再续训   | 同规格候选初始化并形成检查点后停止续训                             | 恢复本 run 检查点，不重回初始化候选                              |

## 受控分割模型生命周期

在目标 GPU 上运行 YOLO 插件 `scripts/validate_managed_lifecycle.py`（完整命令见 [Ultralytics YOLO 插件说明](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference/ultralytics-yolo)），准备真实权重、代表图（至少产 1 非空实例）与 schema 3 JSON 夹具：

```json
{
  "schema": 3,
  "task": "segment",
  "base_model": "yolo26n-seg",
  "framework_version": "8.4.183",
  "frozen_model_ref": {
    "model_version_id": "<候选模型版本UUID>",
    "sha256": "<64位权重SHA-256>",
    "classes_digest": "<规范类别JSON摘要>"
  },
  "classes": ["person"],
  "confidence": 0.01,
  "max_det": 20,
  "min_instances": 1
}
```

三环境变量须同时提供（容器内只读挂载路径，勿与旧 `VALIDATION_CONTROLLED_SEGMENT_*` 混用）：

```bash
export VALIDATION_CONTROLLED_MODEL_WEIGHTS=/fixtures/best.pt
export VALIDATION_CONTROLLED_MODEL_FIXTURE=/fixtures/controlled.json
export VALIDATION_CONTROLLED_MODEL_IMAGE=/fixtures/image.jpg
```

- **通过门禁**：`passed=true`、`blockers=[]`、`runtime_ephemera_clean=true`、`contract_checks` 全真；两轮 `trained:<版本>` 冷加载均产非空实例、显存工作集回收率 ≥ 90%、卸载稳定样本 ≥ 5 且波动 ≤ 64 MiB；终态 `residency.state=unloaded` / `gpu_loaded=false` / PyTorch allocated & reserved 为 0。受控检测同工具设 `task="detect"` 且须核对精确模型身份与冻结 `inference_runtime`。
- 失败保持 `YOLO_MANAGED_LIFECYCLE_VERIFIED=0`；更换镜像、权重、GPU、驱动或模型规格须重验。LibreYOLO 独立插件另验 CUDA 回收。

## 5. GPU 仲裁与硬件故障边界

跨 Backend 单卡共驻/驱逐/容量拒绝/双卡/跨主机按[GPU 仲裁验收手册](/ops/runbooks/gpu-arbitration-acceptance)跑 `preflight` → `run` → `verify`。硬件 Xid / GPU reset / 节点掉电需在专用节点维护窗口单独演练。结束后清理专用容器、测试项目与故障代理，保留仓库外脱敏证据。
