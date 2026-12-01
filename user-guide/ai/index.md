---
title: AI 辅助标注
audience: [annotator, project_admin, super_admin]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# AI 辅助标注

## 五类入口与边界

<ExcalidrawDiagram
  src="/diagrams/shared/ai/task-entry-map.svg"
  alt="AI 五类执行入口及工作台、AI 预标、模型市场三类页面边界关系图"
  caption="五类 AI 执行入口与模型市场、项目设置的职责边界"
/>

- 图中 5 个编号才是实际执行推理的入口；模型市场与项目设置只管能力声明、路由和编排定义。
- **候选 vs 直接更新**：批量预标、单图/单帧 AI、外部预测和视频追踪均先写入候选（需人工采纳才成为正式 Annotation，拒绝/清理不影响人工标注）；**二次推理**直接更新已确认标注的属性或子框；**Magic Box** 返回结果后直接弹类别确认落 bbox。

## 按任务速选入口

| 任务目标 | 入口文档 |
| --- | --- |
| 当前图点/框/笔迹/示例交互分割或 Magic Box | [AI 工具组](../workbench/sam-tool) |
| 对当前图/当前帧跑模型，或对已确认框补属性/子框 | [单图／单帧 AI 与二次推理](./current-task-inference) |
| 逐项或键盘审阅、接受/拒绝 AI 候选 | [审阅 AI 候选](./candidate-review) |
| 多任务批量预标或多阶段 DAG 编排 | [AI 预标](../projects/ai-preannotate) · [全局编排库](../projects/pipeline-library) |
| 视频跨帧 AI 追踪、种子纠偏与分窗审阅 | [视频关键帧传播与 AI 追踪](../workbench/video-propagate) |
| 导入/清理外部模型预测 | [外部预测导入 / 导出](../datasets/prediction-import-export) |
| 冻结数据训练自定义检测/分割模型并回流 | [在线学习](../online-learning/) · [自动训练](../online-learning/automation) · [主动学习](../online-learning/active-learning) |
| 启用服务、处理置灰、取消或重试失败任务 | [启用模型服务](../projects/ml-backends) · [AI 任务与失败恢复](../workflows/failed-prediction-recovery) · [模型市场](../superadmin/model-market) |

## AI 不可用排查顺序

1. 核对当前账号角色与任务编辑/管理权限。
2. 核对项目是否启用对应几何工具单位及「交互式 AI 工具」总开关。
3. 核对项目是否启用声明对应能力（`supported_prompts` / `supported_trackers`）的健康模型服务。
4. 核对批次状态（批量预标须 `active` 或未分派 `draft`）。
5. 确认管理员已启动独立 Inference 服务（服务在线不等于路由和 GPU 仲裁就绪，见[Inference 私有运行指南](/api/guides/inference-runtime)）。

> 推理服务不可用或超时时，平台不会静默降级到其他实例或 CPU 重跑，也不要把连接超时当作作业已停止或结果已回滚。
