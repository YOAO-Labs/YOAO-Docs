# 用户手册媒体维护记录

本文件仅供维护者定位既有素材与历史取舍（通过 `srcExclude` 排除发布），不作为补拍待办或发布门禁。需要新增或替换具体素材时，统一按[按需截图与录屏](../dev/how-to/update-screenshots.md)操作与复核。

## 当前有效媒体布局

- **静态截图（`user-guide/images/`）**：仅保留无法从界面自解释的关键示意图与多模态对照图（如登录/角色概览、数据管理与预标配置、审核画布、工作台布局/OCR/点云环视/视频时间轴、SAM 交互工具条）。大量显性 UI 表单与导航截图已在 `user-guide/` 精简中清理。
- **流程视频（`public/media/**/*.mp4` + WebP 封面）**：通过 `<DocsVideo>` 承载长交互流，覆盖图片 AI（当前题/二次推理/候选审阅/OCR/SAM）、视频追踪与时间轴、3D 点云（环绕/控件/跨帧/多相机种框）、审核退回、项目管理/编排、超大图金字塔与平台运维（GPU 资源/服务池/视频池/连接器）。
- **架构图（`public/diagrams/**/*.svg`）**：内嵌 Excalidraw scene 的可编辑矢量图，经 `<ExcalidrawDiagram>` 引用并由 `pnpm check:diagrams` 校验。
- **首页交互演示**：`HomeHero.vue` 与 `HomeCapabilities.vue` 通过 React + Motion 客户端模拟岛呈现，不依赖 `public/home/**` 静态视频。

## 历史废弃与替代说明（防重复补拍）

- `images/projects/ai-pre-empty-alias.png`：PromptComposer 已在 `ai-pre` 重构中移除。
- `images/export/progress.png`：导出已异步化并迁至顶栏后台任务（JobsBell）。
- `images/superadmin/model-market-runtime-card.png`：运行时视图已改为服务池 → 实例面板 → 详情 Sheet。
- `images/sam/text-three-modes.png`：输出形态改为按模型能力动态裁剪。
- `images/polygon/{vertex-edit,close-hint}.png`、`images/keypoint/{human-pose,hand}.png`：旧问题图/占位图已删，确有需求时再按需实拍。
- 早期绘制/时间轴/审阅/SAM GIF 均已迁移至 `public/media/**/*.mp4`（保留的旧 GIF 预览集中归档于 [marketing-recording-backlog.md](./marketing-recording-backlog.md)）。

## 校验命令

```bash
node scripts/check-orphan-images.mjs --strict
pnpm check:diagrams
pnpm build
```
