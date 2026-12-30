---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 工作台 Shell 架构

Workbench 是图片、视频、3D 点云与审核流共用的页面壳，按两条正交轴解耦：**模式（Mode）**与**画布舞台（Stage）**。

```
WorkbenchShell
  -> useAnnotateMode() / useReviewMode()
  -> WorkbenchLayout
       -> WorkbenchBanners / Topbar
       -> WorkbenchDockWorkspace
            -> 3D shared render surface（单 GPU canvas）
            -> canvas: ViewportDisplayHeader（内联 TrackContextBar） / ToolDock / WorkbenchStageHost（3D 嵌套 MultimodalCanvasDockview + Camera2DStage） / StatusBar / stageOverlay
            -> task-queue | class-palette | inspector | discussion | history
            -> ai-task | video-tracker | video-chapters | track-workbench | tri-view | camera-view | plugin-panel
  -> WorkbenchOverlays
```

## Shell、Mode 轴与 Stage 轴

- **Shell（`WorkbenchShell.tsx` + `state/useWorkbenchShellModel.tsx`）**：负责路由参数、数据查询、history、离线队列、快捷键与槽位接线；不直接渲染具体 Stage 或拼装标注 payload。规则归属：

| 规则 | 归属模块 |
| :--- | :--- |
| 任务切换准入（latest-wins、离开守卫、本地 URL 同步） | `state/taskNavigation.ts` |
| 相对/智能步进与提交质检闸门 | `state/useWorkbenchTaskFlow.ts` |
| Mask 原子变更错误策略与工作流 | `state/maskMutationPolicy.ts`、`state/useMaskMutationWorkflows.ts` |
| 视频 Mask 纠错与 `commitVideoMask` 归属守卫 | `state/useVideoMaskCorrection.ts`、`videoMaskCorrectionFlow.ts` |
| PVS 种子采集与传播对话框 | `state/useTrackerSeedCollection.ts`、`state/trackerSeedPrompts.ts` |
| 批量线 AI 后端选择 | `state/useBatchBackendSelection.ts` |
| 图片/视频创建与更新语义 | `stages/image/useImageAnnotationActions.ts`、`stages/video/useVideoAnnotationActions.ts` |
| Mask 编辑会话（阶段机、rebase、单飞 save） | `state/useMaskEditorSession.ts` / `useMaskEditor.ts` |

- **Mode 轴（`annotate` | `review`）**：`useAnnotateMode()` 提供提交/跳过/撤回/重开/smart next；`useReviewMode()` 提供领取/通过/退回/diff/审核快捷键，共用同一套 Stage 与面板。
- **Stage 轴（`StageKind = "image" | "video" | "3d"`）**：`WorkbenchStageHost` 分派 `ImageWorkbench`、`VideoWorkbench`、`ThreeDWorkbench`；`StageCapabilities`（`stages/types.ts`）仅描述外围能力，不强抽跨模态几何或编辑器接口。跨 Stage 弹窗统一放在 `WorkbenchOverlays`；视频候选审阅条挂载于 `WorkbenchLayout.stageOverlay`。

## 3D 约束与连续浏览

- **两层顶部结构（`Topbar` + `ViewportDisplayHeader`）**：全局 `Topbar.tsx`、各画布/面板顶栏、时间轴单行与底部纯只读 `StatusBar` 统一收敛为 `28px`（`--sc-ctrl-h-sm`）；`Topbar` 承载任务/实体导航、场景名与帧位上下文（`SceneHeaderContext`，图片场景 AI 入口标注为「单帧」）、提交审核、撤销/重做、全屏、设置与布局。每个主舞台、3D 相机子视口与 `Camera2DStage` 顶部挂载共享流式 `shell/ViewportDisplayHeader.tsx`，按 `shell/viewportDisplayRegistry.ts`（pin schema v7，各场景及分屏图标保持全局唯一）声明跨模态通用项与模态专属项，显示设置弹层按场景使用分组 `Tabs`（`点云 / 3D 联动 / 标注 / 画面 / 视图`）、`Switch` 开关与分段选择器；三端均默认置顶 `objectColorMode`、`gridOverlay` 仅限图片、`neighborOverlay` 在非场景图片隐藏，相机 2D 顶栏融合二维显示控制、3D 投影/种框/标定与缩放控件（已移除 `FloatingDock` 与 3D 悬浮视角胶囊；审核图层切换收敛于视口显示栏；`ThreeDViewportStatus` 渲染器与点数统计迁入底部 `StatusBar`）。对象按类别/按对象随机着色状态集中于 `state/objectColorModeStore.ts`（`Shift+H` 跨模态共享，三档选中聚焦同步复用）。
- **多模态嵌套画布与共享渲染 surface（[ADR-0073](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0073-shared-surface-for-3d-docking.md)、[ADR-0215](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0215-multimodal-2d-camera-annotation-model.md)）**：`ThreeDWorkbench` / `usePointCloudScene` 保持唯一 Scene 与 `three/webgpu` renderer；`WorkbenchDockWorkspace` 提供覆盖整个工作区的 GPU canvas 与三视图/相机内容宿主，布局移动零重建 Scene。锁定的中央 `canvas` 面板内部挂载嵌套 `MultimodalCanvasDockview`（本地布局键 `yoao.multimodal.canvasDockLayout.v2`，默认仅打开「3D 点云」页签）。[相机页签与分屏](/user-guide/workbench/pointcloud-projection#画布内相机-2d-页签与分屏)由内层布局管理，不新增外层 Dockview `PanelId`。单一派生 `activeSurface`（`"3d" | "camera-2d"`）严格隔离 `ToolDock`、`ClassPalette`、键盘监听与 `useCamera2DHistory` 二维撤销栈，全工作台同一时刻最多激活 1 个可编辑 Konva `ImageStage`。主相机/三视图交互采用各自完整矩形，遮挡后的可见矩形仅用于 GPU scissor 与低层 DOM 裁剪（由 `workbenchViewportRegions` 计算，独立 CSS 变量避免与 Dockview `clipPath` 冲突）；可见性取原生 group/panel 状态，3D 与相机 2D 选中对象信息卡统一由壳层共享 `SelectedAnnotationCard` 与 `WorkbenchPet` 承载。主视口与三视图失效调度拆分为独立脏标记，邻帧点云动态剔除/逐目标对齐在独立 Worker 中按最新世代异步计算，并接入 10 帧滑动帧耗时滞回的 `AutoPointBudgetController`（支持手动上限覆盖）。
- **Scene 连续浏览（3D & 图片场景共享）**：`scenePlaybackActive` 接入 `useTaskLock(enabled)`——播放时停心跳并释锁，暂停后恢复锁前保持只读；锁请求按任务串行防旧清理误释新锁。`useScenePlaybackDockModel` 人工点选合并 `160ms`，摘要每次最多 `200` 帧；3D 与图片场景共用 `3/6/12/24/48 fps`（默认 `6 fps`）前瞻缓冲与本地预渲染播放（`onDisplayPlaybackFrame`，单调 rAF 节拍对齐，切帧期间持久 `<canvas>` 原子替换相机图消除白帧闪烁，连续切帧/播放保持当前相机 2D 页签或分屏视角，目标帧缺失相机时回退 3D 并提示，暂停/停播后再提交当前任务）、`commands.setLoop`（统一 A/B 区间循环与「播目标」轨迹循环）、`commands.selectObject`（点击轨迹泳道直选/跳帧）以及基于 `scene-timeline` `class_counts` 与 `camera_annotation_counts` 的「标注」类别分轨和当前相机 2D 密度叠加；3D `PlaybackDock` 尾部仅保留紧凑的「质检 / 跨帧任务」双按钮组；页面/画布隐藏、资源错误或等待超 `15s` 自动暂停（恢复后不自动续播）；播放中按编辑快捷键/点击画布仅暂停不提交。
- **3D、相机 2D 与场景统一快捷键**：变换手柄键位为 `g/r/t`（平移/旋转/缩放），释放 `w/a/s/d/q/e` 给 3D 相机漫游；3D、相机 2D 与图片场景统一 `Alt+T` 切换工具栏「单帧 / 轨迹」绘制范围、`Shift+←/→`（不含 `Alt`）为跨帧延续、`Ctrl+Shift+←/→` 为批量延续、`O` 打开非阻断「轨迹操作」面板的缺席操作、`Alt+方向键` / `Alt+Shift+方向键` 为细/粗框体微调（3D 含 `PageUp`/`PageDown`/`,`/`.`）；多模态画布提供 `Alt+0`（切回 3D）、`Alt+[/]`（切换相机页签）、`Alt+S`（`3D | 2D` 分屏）与 `Alt+\``（切换分屏焦点面），相机 2D 舞台内按 `S` 切换 3D 种框模式；图片场景裸 `←/→` 步进场景帧、选轨时 `[`/`]` 跳边界、`Alt+[/]` 调二维层级、`Space` 轻点播停 / 长按拖拽平移；3D 额外提供 `Tab`/`` ` `` 对象轮换、`b/p/v/m/Delete/Backspace`、Q 拟合系列、`Shift+F`（翻转 180°）、`Alt+A`（AOI 裁剪框）、`Alt+V`（三视图面板）、`[`/`]`（轨迹边界）与小键盘 `1/3/7`，由 `ThreeDWorkbench` / `useThreeDNavigation` / `Camera2DStage` 按当前 `activeSurface` 本地监听接管，在 `stageKind === "3d"` 时经 `threeDOwnedKeys` 从全局 `dispatchKey` 忽略并登记在 `hotkeyBindings.ts` Fixed 清单参与冲突检查；DOM 退让统一匹配 `[data-playback-dock]`。

## 交互 AI、视频轨迹上下文与工具命令

- **交互 AI 顶栏（`InteractiveToolBar`）**：配置状态归属既有路由/偏好/`useInteractiveAI`（折叠用 `hidden` 不重置状态）；`useBackendRouting` 与 `useMLCapabilities` 错误仅 refetch 失败 query；`data-workbench-ai-toolbar` 仅保护控件路径不全局屏蔽画布。
- **单图/单帧 AI 请求（`useWorkbenchAiRequest` / `AIPredictionPopover`）**：提交时冻结任务/帧/后端/模型/输入，图片通过 `async_jobs.celery_task_id` 匹配，视频用 `AbortSignal`；切题/卸载使旧请求失效。Inspector 候选属性编辑与接受共用 `acceptWithReviewEdits`。
- **内联轨迹上下文与三分组检查器（`TrackContextBar` + `SceneTracksSection`）**：`shell/TrackContextBar.tsx` 为视频（`VideoTrackContextBar`）、3D 场景、相机 2D 与图片场景共享的紧凑轨迹上下文组件（`inline` 模式嵌入 `28px` `ViewportDisplayHeader`，带 `data-workbench-track-context` 让背景快捷键退让），以摘要下拉菜单展示帧位、`#N` 轨号、模态徽章（`3D 轨迹` / `<相机名> 2D 轨迹`）、关键帧/派生/插值/保持/outside 状态与上/下边界跳转，并常驻渲染内联轨迹操作按钮（未选轨迹时置灰禁用以稳定顶栏布局）；视频显隐规则由 `annotationFrameScope`、`videoFrameViews.visibleInReviewMode` 与 `is_hidden`/会话隐藏集合统一约束。`annotationToBox` 保留 `track_id` / `scene_track_id` / `temporal_role` / `sensor_role`，右侧 `AIInspectorPanel` 在三类时序工作台统一呈现互斥的 `AI 待审 / 人工 / 轨迹` 三分组（单帧标注归入「人工」，轨迹标注仅归入「轨迹」，场景端由 `shell/SceneTracksSection.tsx` 与 `Box3DMultiCameraMatrix.tsx` 承载当前帧状态、模态徽章直达相机视图、多相机覆盖矩阵、快捷显隐/锁/改类/删本帧、播目标、轨迹操作与内联属性）与「全部 / 当前帧」筛选，左侧 `TaskQueuePanel` 为场景项目展示场景摘要头与 `F{n}` 帧号标识。
- **视频工具作用范围（`useVideoToolCommands`）**：`useWorkbenchState` 维护单份 `VideoTool` + `frame/track` 范围；所有工具切换、快捷键、对象选中与追踪种子采集均经统一准入查询/丢弃 `VideoStageControls.getDrawingDraft`（或 `maskNavigationGuardRef`）并在异步确认后复核上下文代次。`ToolDock` 由 `splitToolDock` + `ResizeObserver` 按真实容器高度自动溢出到「更多」。
- **视频追踪审阅范围（`videoTrackerReviewScope`）**：`TrackerJobStore` 保存当前审阅作业、目标 ID 与源帧窗口，新候选不抢占已选作业，revision 更新仅与合法目标求交，epoch/generation 阻止旧任务响应复活候选；控件带 `data-workbench-tracker-review`。
- **图片手工创建事务**：
  - Polygon 拖动自动采样（`usePolygonAutoPoints`）按 `8 CSS px` 间隔批量追加，上限 `20,000` 点（超 `500` 顶点切单 Konva Shape 绘制）；沿边界追踪（`usePolygonBoundaryTrace`）确认前通过 annotations GET 核验来源。
  - `bboxCreationMode` 按下时锁存中心模式或 Alt；连续创建意图 `(projectId, tool_unit_id, class_name, tool)` 与草稿阶段机（`class/attributes/saving/error`）同步防重提交，在线成功或 IndexedDB `enqueueDurably` 原子提交后才释放草稿。

## 右栏：AI 检查器 + 讨论面板

`WorkbenchDockWorkspace` 是 Dockview 唯一 React 适配层，`workbenchPanelRegistry` 定义 13 个固定面板，`workbenchLayoutExecutor` 执行原位移动/停靠/浮动/隐藏/预设与一次会话级撤销（不触发全树 `fromJSON`，不保存业务状态，无 popout）：

| Panel ID | 内容 | 生命周期与约束 |
| :--- | :--- | :--- |
| `canvas` | ToolDock、当前 Stage、StatusBar | `always`；独占稳定 group，禁止浮动/关闭/标签化 |
| `task-queue` / `class-palette` | 任务队列 / 类别面板 | `onlyWhenVisible`；可停靠/标签/浮动/隐藏 |
| `inspector` / `discussion` | 标注详情与 AI 候选 / 评论与 Issue | `always`；隐藏保留未完成编辑与输入 |
| `history` | 标注历史记录 | `onlyWhenVisible`；全 6 个 context 可用 |
| `ai-task` / `video-tracker` | 单图单帧 AI / 视频追踪 | `always`；分别限图片·视频 / 视频 context |
| `video-chapters` | 视频章节 | `onlyWhenVisible`；限视频 context |
| `track-workbench` | 统一非阻断「轨迹操作」面板（视频轨迹操作 / 3D & 2D 场景批量传播、插值与生命周期） | `onlyWhenVisible`；全 6 个 context 可用，默认停靠至 `inspector` 分组标签，不遮挡画布 |
| `tri-view` / `camera-view` | 3D 三视图 / 相机停靠图库 | `always`；限 3D context（相机 `floating` / `docked` 整组互斥，图库最小图宽 `240px`、间距 `8px`） |
| `plugin-panel` | `PluginInspectorHostPanel`、`DeclarativePluginView`、`useWorkbenchPluginBridge` | `onlyWhenVisible`，仅图片、视频标注和审核。按账号、任务、安装修订与面板隔离会话；无插件时只隐藏运行中的页签，保存布局和预设仍保留其停靠位置。视图动作只读，提案参数使用声明的 Schema；`PluginProposalOverlay` 在图片和视频中绘制静态矢量预览，不进入 SAM 的选中或细化流程。属性历史命令携带结果版本；审核模式不允许提案。 |

- 隐藏面板仅移入不可见 `parking` group 并记回迁锚点（不调 `removePanel`）。`DiscussionPanel` 与独立 `history` 面板分治讨论与历史（由 `useActiveIssueStore.tabRequestTick` 跳转 issues）。
- **紧凑模式**：工作区宽 `≤1024px` 时锁存桌面快照、外围面板移入 `parking` 每次仅单面板打开 `compact-overlay`（不向服务端写回）；宽 `<768px` 显示阻断页；返回桌面宽时原位恢复。

### 布局偏好与命名预设

存放于 `user.preferences.workbench.layout.workspace`（`engine: "dockview@8"`，`contexts` 覆盖 `annotate|review × image|video|3d` 六项闭集，当前读写 `schemaVersion: 9`，兼容读 1–9 并自动无损升迁新增外围面板，更高版本进只读标准布局）：

- **清洗边界（`workbenchLayoutSnapshot`）**：UTF-8 JSON `≤64 KiB`、树深 `≤12`、节点 `≤56`、13 panel + 最多 13 用户 group + 1 parking group（`returns` 上限 `12`）。
- **单一写入者（`useWorkbenchWorkspaceLayout`）**：初始 GET 结算前禁用写入；变更防抖 `300ms` 单飞定向 PATCH 当前 context（后端锁行防 `409 layout_schema_downgrade`）。
- **命名预设（`workspace.namedPresets` / `useWorkbenchNamedPresets`）**：每账号最多 `5` 条、名称 `≤40` 字，以独立 `namedPresetsRevision` 做 CAS（冲突返 `409 named_presets_conflict`），与 `contexts` 写入键互不相交；旧 `floatingSelection`、`cameraPanels`、`pointcloudCamera` 仍归 `useWorkbenchConfig`。

## Mask 变更、图片切割与事件隔离

- **Mask 动作与变更（`useMaskPrimaryActionOwner` / `useMaskMutationWorkflows`）**：单飞保护预览→上传→保存全链；实例原子操作在预览期快照成员版本，刷新带 token 防 stale 结果 rebase 到新会话，失败保留草稿；`useVideoMaskCorrection` 与 `selectTask` 离开守卫（视频 → Mask 顺序）校验会话代次防止迟到写入。
- **图片切割与原子历史（[ADR-0074](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/archive/0074-atomic-annotation-slice-restore.md)）**：Polygon 切割（`usePolygonSlice`）与 Mask 切割（`slice_mask` → `mask-mutations:commit`）均入栈受限 `slice` history 命令（不嵌套叶批次，记录原操作 ID、版本集、30 天恢复期限与幂等键），undo/redo 成功后才移动栈。
- **事件隔离标记（`workbenchInteractionGuards.ts`）**：设置窗口（`data-workbench-settings`）、工具溢出菜单（`data-workbench-tool-menu`）、快捷键面板（`data-workbench-hotkeys`）、视频工具确认框（`data-workbench-video-tool-confirm`）与上下文工具栏（`data-workbench-context-*`）统一接入 `isWorkbenchInteractionBlocked(event)`，开窗时清空 held-key 与空格平移并暂停视频（不对齐网格）。

## 偏好四分树、快捷键改绑与上下文工具栏

- `useWorkbenchShortcutPreferences` 与管理页 `TopBar` 共用登录账号的偏好缓存。缺省采用 `character`。物理模式将 `KeyboardEvent.code` 解析为美式键位，录制和执行共用 `shortcutMode.ts`。例如 `KeyV` 对应 `v`，`Digit4` 对应 `4`，按住 Shift 时对应 `$`。保留原始 `key + modifiers` 绑定结构，缺少位置时不回退到字符匹配。
- 管理页的单个 `keydown` 监听器使用 TanStack 的显式字符或位置匹配。工作台继续由 `createCommandEventMatcher` 解析可改绑命令，固定命令沿用原事件。模式请求和命令请求分别排队，成功响应只合并被写入的字段。会话更换后旧响应失效，失败时可重试或撤销这次模式更改。
- `useWorkbenchFocusLoss` 在窗口失焦、页面隐藏、`pagehide` 以及桌面端 `__YOAO_DESKTOP__.onFocusState`（`blur` / `hide` / `dialog_open` / `suspend`）时清理按住状态。视频与图片场景仅在有效的空格按下和松开之间没有拖拽时切换播放。3D 播放区单独接收首次按下，漫游在失焦后等待下一次真实按下。
- **个人版动作隔离与桌面桥接（`desktopBridge.ts` / `DesktopBridgeHost.tsx`）**：`dispatchKey`、`useWorkbenchHotkeys`、`useReviewMode` 与 `HotkeyCheatSheet` 按 `isPersonal` 隔离团队动作——个人版默认不将 `E` 映射到任务完成（保留 Mask 橡皮 `E` 与视频 `E`，并在 `FIXED_SHORTCUTS` 保留 `fixed.image.submit` 防止改绑冲突）、隐藏团队审核条目并禁止挂载审核键盘监听；`useWorkbenchWorkspaceUi` 通过 `formatAriaKeyShortcuts` 仅为字符模式下有效且无冲突的工具命令输出 `ToolDock` 的 `aria-keyshortcuts`。桌面端由 `DesktopBridgeHost` 统一订阅白名单命令（`open_folder` / `open_diagnostics`）与安全路由跳转，并将工作台保存/Mask 草稿守卫与 `useUnsavedWarning` / `useUnsavedSettingsGuard` 统一接入 `registerUnsavedGuard`，另在账户菜单提供「桌面诊断与信息」可见入口（展示脱敏日志、图形模式重置、远端计算状态、HTTPS 更新源校验与卸载数据保护说明）。
- `useBboxNudges` 保存图片框预览。松键、失焦与离开保护共用进行中的保存，逐框核对会话、任务、锁、选中状态及原几何。为防整表乐观回滚覆盖相邻写入，同批请求串行执行。仅服务端确认或已持久入队的变更进入撤销历史。失败项保留在内存中，离开前重试，仍失败时由用户选择是否放弃。

- **偏好四分树（`user.preferences.workbench`）**：含 `common`、`image`、`video`、`pointcloud`（后端模型均 `extra="forbid"`，迁移 `0103` 改写存量）、顶层 `layout` 与 `shortcuts`。`state/workbenchSettingsFields.ts` 为个人页与 `WorkbenchSettingsDialog` 单一字段注册表；`ProjectRenderingConfig` 保持平铺并映射到 `image.*` 覆盖；`useWorkbenchConfig.setFields()` 300ms 防抖保存。
- **快捷键四层链路**：`HOTKEYS`（稳定 id）→ `hotkeyBindings.ts`（可编辑命令 + `FIXED_SHORTCUTS` + 冲突引擎）→ `useWorkbenchShortcutPreferences`（定向 PATCH `workbench.shortcuts`，每命令 ≤2 条，不降级 `schemaVersion`）→ `dispatchKey(ctx.matchCommand)`。仅可证明域/谓词互斥的命令允许共用键（否则拒确认，加载时成对停用冲突覆盖）；类别直选固定数字槽 `1–9, 0`（视频实际尺寸与 3D 重置让位至 `Shift+Digit0`，属性数字键仅聚焦 `AttributeForm.shortcutRegion` 时生效）；IME 组合期与 AltGr 不触发命令。
- **可复用上下文工具栏（`shell/ContextToolbar.tsx`）**：Mask、交互 AI、二次推理与视频追踪审阅共用左侧胶囊 + 顶部展开完整栏；业务状态放容器外（关闭动画后卸载完整栏内容）；呈现优先级（`workbenchContextToolbar`）为：活动 Mask / 交互 AI > 追踪审阅 > 二次推理 / 能力恢复。
