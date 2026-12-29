---
title: LibreYOLO 训练器插件
audience: [project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# LibreYOLO 训练器插件

官方插件 `yoao.trainer.libreyolo`（`YOAO-Plugins/plugins/trainer/libreyolo/`，当前版本 `1.0.0`，协议 `yoao-trainer/v1`，无 `ultralytics` 依赖）支持用冻结检测标注训练 YOLO9 检测模型并回流至独立 LibreYOLO 推理插件。

- **隔离与运行时**：由 `training-supervisor` 按 `@sha256:...` 启动一次性断网非 root 容器（`libreyolo==1.6.0`、`torch==2.14.1+cu132`、`torchvision==0.29.1+cu132`），同物理 GPU UUID 串行执行；须经插件市场或 `POST /api/v1/admin/trainer-plugins/trials` 触发在线执行器自动试训核验并启用（详见[训练器插件自动核验与启用](/plugins/manage/trainer-install)），且节点备妥 SHA-256 匹配的基础权重。上游参考：[README](https://github.com/LibreYOLO/libreyolo/blob/809009bc294daa6e75e0976ab7cfdd0057d17d79/README.md) · [`config.py`](https://github.com/LibreYOLO/libreyolo/blob/809009bc294daa6e75e0976ab7cfdd0057d17d79/libreyolo/training/config.py)。

## 支持的模型与任务

| 基础模型 ID | 任务 | 平台训练 / 下载 | 平台回流 |
| --- | --- | --- | --- |
| `libreyolo9t` / `9s` / `9m` / `9c` | 图片目标检测（`detect`） | 支持 | 资格核验后支持原生插件推理、试用与默认预标 |
| `libreyolo9e` | 图片目标检测 | 不支持新训练 | 历史记录与产物仍可读 / 下载 |

- 未开放分割 / 分类 / 姿态 / 旋转框、项目候选权重初始化、随机初始化、`evaluate_train`、增强预览、共享逐样本评估与主动选样；配方、克隆与断点续训已支持。配置用法见[训练配置与复用](/user-guide/online-learning/configuration)。

## 完整参数对照表

覆盖 `TrainConfig` 与 `YOLO9Config` 合并后的 92 项（同名取 YOLO9 覆盖值；仅可编辑项允许覆盖）：

<!-- training-reference:libreyolo:start -->

### 可编辑（35 项）

| 参数与用途 | 仓库默认 | 平台默认或处理 | 范围与说明 |
| --- | --- | --- | --- |
| `imgsz`<br>输入尺寸 | `640` | `640` | 整数，≥ 128，≤ 1280；32 的倍数 |
| `epochs`<br>训练轮次 | `300` | `50` | 整数，≥ 1，≤ 1000 |
| `batch`<br>固定批大小 | `16` | `8` | 整数，≥ 1，≤ 64 |
| `optimizer`<br>优化器 | `"sgd"` | `"sgd"` | `"sgd"`、`"adam"`、`"adamw"` |
| `lr0`<br>初始学习率 | `0.01` | `0.01` | 数值，> 0，≤ 0.1 |
| `momentum`<br>SGD 动量 | `0.937` | `0.937` | 数值，≥ 0，≤ 0.9999 |
| `weight_decay`<br>权重衰减 | `0.0005` | `0.0005` | 数值，≥ 0，≤ 0.1 |
| `nesterov`<br>Nesterov 动量 | `true` | `true` | 布尔值 |
| `scheduler`<br>学习率计划 | `"linear"` | `"linear"` | `"linear"`、`"cos"`、`"warmcos"` |
| `warmup_epochs`<br>预热轮次 | `3` | `3` | 整数，≥ 0，≤ 100 |
| `warmup_lr_start`<br>预热起始学习率 | `0.0001` | `0.0001` | 数值，≥ 0，≤ 0.1 |
| `no_aug_epochs`<br>末尾关闭增强的轮次 | `15` | `15` | 整数，≥ 0，≤ 1000 |
| `min_lr_ratio`<br>最低学习率比例 | `0.01` | `0.01` | 数值，≥ 0，≤ 1 |
| `mosaic_prob`<br>Mosaic 概率 | `1.0` | `1.0` | 数值，≥ 0，≤ 1 |
| `mixup_prob`<br>MixUp 概率 | `0.0` | `0.0` | 数值，≥ 0，≤ 1；别名 `"mixup"` |
| `hsv_prob`<br>HSV 扰动概率 | `1.0` | `1.0` | 数值，≥ 0，≤ 1 |
| `flip_prob`<br>左右翻转概率 | `0.5` | `0.5` | 数值，≥ 0，≤ 1 |
| `degrees`<br>随机旋转角度 | `0.0` | `0.0` | 数值，≥ 0，≤ 180 |
| `translate`<br>随机平移比例 | `0.1` | `0.1` | 数值，≥ 0，≤ 1 |
| `mosaic_scale`<br>Mosaic 缩放区间 | `[0.5, 1.5]` | `[0.5, 1.5]` | 2 项数组，元素为 数值，> 0，≤ 3；按升序排列 |
| `shear`<br>随机剪切角度 | `0.0` | `0.0` | 数值，≥ 0，≤ 45 |
| `perspective`<br>透视幅度 | `0.0` | `0.0` | 数值，≥ 0，≤ 0.001 |
| `flipud`<br>上下翻转概率 | `0.0` | `0.0` | 数值，≥ 0，≤ 1 |
| `ema`<br>指数移动平均权重 | `true` | `true` | 布尔值 |
| `ema_decay`<br>EMA 衰减系数 | `0.9999` | `0.9999` | 数值，> 0，≤ 1 |
| `nbs`<br>标称批大小（梯度累积） | `null` | `null` | `null` 或 整数，≥ 1，≤ 256 |
| `val_loss`<br>计算验证损失 | `false` | `false` | 布尔值 |
| `min_samples`<br>每轮数据集样本数下限 | `0` | `0` | 整数，≥ 0，≤ 20000 |
| `class_balanced`<br>按类别平衡采样 | `false` | `false` | 布尔值 |
| `patience`<br>早停耐心轮次 | `50` | `50` | 整数，≥ 0，≤ 1000 |
| `seed`<br>随机种子 | `0` | `42` | 整数，≥ 0，≤ 2147483647 |
| `max_labels`<br>每张图片最大训练框数 | `300` | `300` | 整数，≥ 1，≤ 1000 |
| `aux_weight`<br>辅助检测头损失权重 | `0.25` | `0.25` | 数值，≥ 0，≤ 10 |
| `warmup_momentum`<br>预热动量 | `0.8` | `0.8` | 数值，≥ 0，≤ 1 |
| `letterbox_pad`<br>Letterbox 填充位置 | `null` | `"center"` | `"topleft"`、`"center"` |

### 平台固定（25 项）

| 参数与用途 | 仓库默认 | 平台默认或处理 | 范围与说明 |
| --- | --- | --- | --- |
| `size`<br>模型规格 | `"s"` | 由基础型号派生 `t/s/m/c` | 由平台管理，不能覆盖 |
| `num_classes`<br>类别数量 | `80` | 冻结的原生类别数量 | 由平台管理，不能覆盖 |
| `data`<br>固定数据集 | `null` | 冻结训练包的本地 YAML 路径 | 由平台管理，不能覆盖 |
| `data_dir`<br>数据目录 | `null` | `null`，使用冻结 YAML 中的路径 | 由平台管理，不能覆盖 |
| `single_cls`<br>单类别模式 | `false` | `false` | 由平台管理，不能覆盖 |
| `classes`<br>类别过滤 | `null` | `null` | 由平台管理，不能覆盖 |
| `device`<br>执行设备 | `"auto"` | `"cuda:0"` | 由平台管理，不能覆盖 |
| `sync_bn`<br>同步批归一化 | `true` | `false` | 由平台管理，不能覆盖 |
| `amp`<br>混合精度 | `true` | `false` | 由平台管理，不能覆盖 |
| `amp_dtype`<br>混合精度类型 | `"float16"` | `"float16"` | 由平台管理，不能覆盖 |
| `project`<br>输出根目录 | `"runs/train"` | 本次执行的独立产物目录 | 由平台管理，不能覆盖 |
| `name`<br>输出子目录 | `"yolo9_exp"` | `"framework"` | 由平台管理，不能覆盖 |
| `exist_ok`<br>允许已有目录 | `false` | `false` | 由平台管理，不能覆盖 |
| `save_period`<br>周期保存 | `10` | `0` | 由平台管理，不能覆盖 |
| `eval_interval`<br>验证间隔 | `10` | `1` | 由平台管理，不能覆盖 |
| `max_det`<br>最大检测数 | `300` | `300` | 由平台管理，不能覆盖 |
| `eval_max_det`<br>COCO 评估检测数 | `null` | `100` | 由平台管理，不能覆盖 |
| `faster_coco_eval`<br>加速 COCO 评估 | `true` | `false` | 由平台管理，不能覆盖 |
| `save_plots`<br>原生绘图 | `false` | `false` | 由平台管理，不能覆盖 |
| `plot_samples`<br>绘图样本数 | `8` | `8` | 由平台管理，不能覆盖 |
| `workers`<br>数据加载进程数 | `8` | `2` | 由平台管理，不能覆盖 |
| `cache`<br>数据缓存 | `false` | `false` | 由平台管理，不能覆盖 |
| `resume`<br>断点恢复 | `false` | 首次 `false`；续训使用已核验检查点路径 | 由平台管理，不能覆盖 |
| `log_interval`<br>日志间隔 | `10` | `10` | 由平台管理，不能覆盖 |
| `allow_download_scripts`<br>数据下载脚本 | `false` | `false` | 由平台管理，不能覆盖 |

### 尚未验证（18 项）

| 参数与用途 | 仓库默认 | 平台默认或处理 | 范围与说明 |
| --- | --- | --- | --- |
| `cuda_graph`<br>CUDA Graph | `false` | 执行器固定 `false` | 功能尚未开放 |
| `compile`<br>编译模型 | `false` | 执行器固定 `false` | 功能尚未开放 |
| `freeze`<br>冻结层或模块（需验证具体命中） | `null` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `distill_model`<br>蒸馏教师模型 | `null` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `dis`<br>蒸馏损失权重 | `null` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `distill_loss_type`<br>蒸馏损失类型 | `"mgd"` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `distill_mask_ratio`<br>蒸馏掩码比例 | `0.65` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `distill_tau`<br>蒸馏温度 | `1.0` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `distill_normalize`<br>蒸馏特征归一化 | `false` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `average_best`<br>最佳检查点平均数量 | `0` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `export_check`<br>训练后导出检查 | `false` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `precise_bn`<br>精确 BN 统计批次数 | `0` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `profile`<br>性能分析 | `false` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `profile_then_stop`<br>性能分析后停止 | `false` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `profile_warmup`<br>性能分析预热步数 | `5` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `profile_steps`<br>性能分析采样步数 | `20` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `profile_trace`<br>保存性能追踪 | `true` | 不开放 | 需要额外训练、恢复或产物资格验证 |
| `profile_open`<br>打开性能追踪 | `true` | 不开放 | 需要额外训练、恢复或产物资格验证 |

### 其他任务／模式（14 项）

| 参数与用途 | 仓库默认 | 平台默认或处理 | 范围与说明 |
| --- | --- | --- | --- |
| `mixup_scale`<br>MixUp 缩放区间 | `[0.5, 1.5]` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `auto_augment`<br>分类自动增强策略 | `null` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `erasing`<br>分类随机擦除概率 | `0.0` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `mixup`<br>其他路径的 MixUp 参数 | `0.0` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `cutmix`<br>其他路径的 CutMix 参数 | `0.0` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `scale`<br>其他路径的缩放区间 | `[0.5, 1.0]` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `crop_pct`<br>分类裁剪比例 | `null` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `lora`<br>LoRA | `false` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `cls_pw`<br>类别正样本加权 | `0.0` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `class_weights`<br>类别加权 | `false` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `mask_downsample_ratio`<br>分割掩码下采样比例 | `4` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `copy_paste`<br>实例 Copy/Paste 概率 | `0.0` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `copy_paste_mode`<br>Copy/Paste 来源模式 | `"flip"` | 不开放 | 当前检测训练不使用，或属于其他路径 |
| `rot90`<br>旋转框直角旋转概率 | `0.0` | 不开放 | 当前检测训练不使用，或属于其他路径 |

<!-- training-reference:libreyolo:end -->

## 参数名称、依赖与默认值差异

平台使用 LibreYOLO 的原生键：优化器为小写 `sgd`、`adam`、`adamw`；增强概率为 `mosaic_prob`、`mixup_prob` 和 `flip_prob`，不照搬 Ultralytics 的同类键。平台只为 `mixup_prob` 开放 `mixup` 别名，二者不能同时提交。参数表中另列出的原生 `mixup` 字段属于其他路径，不是当前 YOLO9 检测的可编辑项。

与原生默认相比，平台把 `epochs` 改为 `50`、`batch` 改为 `8`、`seed` 改为 `42`，并把新训练的 `letterbox_pad` 明确设为 `center`。设备、AMP、加载进程、验证频率与产物配置由平台固定，不能通过 YAML 覆盖。

| 条件                               | 生效或校验规则                                                        |
| ---------------------------------- | --------------------------------------------------------------------- |
| 优化器不是 `sgd`                   | 动量、Nesterov 与动量预热不生效，显式提交会拒绝                       |
| 使用 `sgd` 且启用 Nesterov         | `momentum` 必须大于 0                                                 |
| `warmup_epochs=0`                  | 起始预热学习率与动量预热不生效                                        |
| 学习率计划不是 `linear`            | `warmup_momentum` 不生效                                              |
| 关闭 `ema`                         | `ema_decay` 不生效                                                    |
| 预热开启且 `warmup_lr_start > lr0` | 默认值随 `lr0` 调整；显式越界覆盖会拒绝                               |
| `mosaic_prob=0`                    | YOLO9 Mosaic 分支的旋转、平移、缩放、剪切、透视和 MixUp 不生效        |
| 默认 `no_aug_epochs` 覆盖全程      | 随短训练缩短为至多 `epochs - 1`；显式覆盖全程时，相关增强会标为不生效 |

## 指标、检查点与回流

训练过程提供原生总损失 `train/loss`，`val_loss` 可选择是否计算原生验证损失。当前没有训练集逐轮 Precision、Recall 或 mAP 表现，也没有分类别最终指标。

最终报告保存 mAP50-95、mAP50、mAP75 和 AR100。原生 `precision`／`recall` 别名分别对应 mAP50-95／AR100，平台不把它们当作常规 Precision／Recall。没有预测时可能没有执行 COCO 评估后端，零指标仍保留，但缺少评估身份时不能参与同口径排名。

断点续训要求当前实验的完整检查点，核对原生任务、模型家族、类别顺序、优化器、随机状态及历史最佳权重。缺失或不匹配的状态会明确失败；不把最后权重冒充最佳权重，也不承诺恢复后与连续训练逐位一致。

YOLO9 t/s/m/c 回流时再次核对格式、原始类别与权重字节。独立插件的 CUDA 配置固定 LibreYOLO 1.6.0、PyTorch `2.14.1+cu132`、torchvision `0.29.1+cu132` 和 CUDA 13.2，使用 FP32 并关闭 half、AMP、TF32；显式 CPU 开发或历史配置不是 GPU 失败时的回退。实际运行时及资格独立固定，不修改原始训练收据。负责人仍须完成类别绑定、固定样本试用，并明确发布默认预标选择。YOLO9 e 以及其他家族未开放回流，见[模型回流](/user-guide/online-learning/models)。

## 目前的局限性

- 训练限受控 YOLO9 图片检测；仓库支持其他模型和任务，不会自动扩大平台目录。
- 新实验暂不开放项目候选初始化、从零训练、任意权重上传、LoRA、层冻结、蒸馏、CUDA Graph、编译或外部实验跟踪器注入。
- 训练固定使用单张 GPU，AMP、同步 BN、缓存与下载脚本均关闭，未开放 DDP、自动批大小或 CPU 训练。执行器另固定 CPU 线程，显存不足不会自动改小参数。
- 原生增强预览、共享逐样本评估和主动选样尚未开放；已有原生试用与默认预标流程可以继续使用。
- 缺少常规 Precision／Recall、训练集表现和分类别报告时保持缺失；跨框架不能直接对比分数。训练参数表与[逐样本固定阈值评估](/user-guide/online-learning/sample-evaluation)的设置用途不同。
- YOLO9 e 不支持原生执行，历史记录与产物仍可读取、下载；回流限 t/s/m/c。训练产物不自动安装或激活插件、启用项目或改变默认预标模型。

需要实例分割或逐轮训练集表现时，查看 [Ultralytics 训练器插件](./ultralytics-yolo)的对应能力与参数。
