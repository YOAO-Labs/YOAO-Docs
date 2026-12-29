---
title: 在线学习
audience: [project_admin, super_admin]
type: explanation
status: stable
last_reviewed: 2026-12-17
---

# 在线学习

将项目中已审核的标注冻结为不可变训练数据版本，在独立 GPU 执行器训练检测或实例分割模型，再将权重回流为项目预标模型的闭环。预标候选、加载试用和评估结果**不会**自动成为训练真值，须经人工采纳、修正、提交与审核后才进入下一轮数据版本。

## 核心对象关系

```
已审核标注 ─► 训练数据版本（冻结快照）─► 训练实验 / 执行记录 ─► 候选模型 ─► 推理服务部署 ─► 默认预标选择
```

- **项目子路由与无跳页交互**：项目内在线学习按独立路由组织为训练实验（`/projects/:id/learning/experiments`）、训练数据（`/data`）、模型与发布（`/models`）、自动训练（`/automation`）、样本评估（`/evaluations`）和主动学习（`/active-learning`），旧 `?tab=` 链接自动重定向。新建主动学习轮次（`/active-learning/new`）与新建逐样本评估（`/evaluations/new`）以叠加在列表页之上的宽模态窗口呈现（右侧常驻预算或评估摘要）；在数据版本与模型列表中点击条目默认打开右侧贴边抽屉（URL 同步 `?drawer=dataset:<id>`、`?drawer=model:<id>`、`?drawer=lineage:<kind>:<id>`），支持连续翻阅与血缘跳转而不卸载列表，抽屉顶栏提供「独立页查看」入口并完整保留原有独立深链路由。
- **任务独立演进**：图片目标检测与图片实例分割各自维护独立的数据版本、实验、默认预标选择与自动策略（设分割默认模型不覆盖检测默认模型；显式指定模型的管线与已排队任务保持各自固定来源）。
- **角色分工**：项目负责人负责冻结数据、训练、类别绑定、试用与发布；超级管理员负责训练执行器与推理服务（两者可分属不同服务，全局注册后仍须在项目启用）。
- **脚本与 CLI**：[Python SDK](/sdk/python-client#在线学习命名空间) 与 [yoao learning CLI](/sdk/cli#yoao-learning) 复用同一权限、预检摘要与版本冲突保护；创建日期筛选按 UTC 日界（结束日含全天）。

## 当前支持范围

| 任务与训练器 | 训练数据与能力 | 回流与评估边界 |
| --- | --- | --- |
| **Ultralytics 图片检测** | 矩形框；YOLOv8/11/26 n/s/m/l/x；支持训练集逐轮评估、从零训练、增强预览（YOLO11）与参数搜索 | 受控回流、试用、默认预标、父框裁剪阶段、逐样本评估与主动选样 |
| **Ultralytics 图片实例分割** | 简单多边形或原生实例 RLE；YOLOv8/11/26 n/s/m/l/x；支持训练集逐轮评估与从零训练 | 受控原图掩码回流、整图预标、掩码逐样本评估与主动选样；暂不支持参数搜索/增强预览/裁剪阶段 |
| **LibreYOLO 图片检测** | 矩形框；YOLO9 t/s/m/c；原生训练与检查点续训 | 支持在独立插件按 CPU / CUDA 资格回流；共享逐样本评估与主动选样未开放 |

> 视频、点云、分类、关键点与旋转框暂未开放本章训练流程；完整边界见[常见问题与能力边界](./troubleshooting#能力速查)。

## 专题导航

- 闭环上手：[完成第一轮与第二轮](./quick-start) · [训练数据版本](./data-versions) · [创建与管理实验](./experiments) · [训练配置与复用](./configuration)
- 训练器参数对照：[Ultralytics YOLO 训练器插件](/plugins/official/trainer/ultralytics-yolo) · [LibreYOLO 训练器插件](/plugins/official/trainer/libreyolo)
- 监控与决策：[训练监控与指标](./metrics) · [实验比较与参数搜索](./comparison) · [模型回流与默认预标](./models) · [逐样本评估](./sample-evaluation)
- 自动化与排障：[自动训练策略](./automation) · [主动学习选样](./active-learning) · [常见问题与能力边界](./troubleshooting)

## 数据谱系与存储边界

- 支持托管原件与原地引用目录，冻结时按完整 SHA-256 复制到独立训练存储，后续源变更不改写已就绪版本。
- 执行器核对原生加载器实际接纳的训练/验证成员，在成功产物 `manifest.json` 中写入 `input_membership` 回执防止静默漏项。
- 训练新分配桶切换见[九用途映射](../datasets/purpose-bindings#切换训练文件的新分配位置)；已有版本、实验与评估继续按各自保存位置读取。
