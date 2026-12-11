---
audience: [annotator, reviewer, project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-11
---

# 设置页

`/settings` 按角色开放 5–6 个分区：个人资料、标注偏好、API 密钥、我的反馈、通知偏好（全员可见）以及**系统设置（仅 `super_admin`）**。

## 个人资料与账号安全

- **头像**：支持 PNG / JPEG / WebP（≤ 2 MB），服务端按短边居中裁切缩放至 256×256；也可选 32 款内置像素头像。跨窗口并发修改可能冲突，刷新后重试避免覆盖；旧头像若缺少存储归属需重新上传，无法通过改存储配置恢复。
- **邮箱与角色**：均为只读，不可自助修改或升级。
- **密码规则**：至少 8 位，必须同时包含大写字母、小写字母与数字。管理员重置生成的临时密码会在登录后强制先改密。
- **退出其他设备**：仅撤销其他浏览器/设备的登录会话，**不会**吊销个人 API 密钥。
- **申请注销账号**：写入冷静期（7 天，期间可撤销）；管理员临时停用/恢复账号不会自动撤销该申请。若申请人是超级管理员，申请及到期执行前均要求系统至少还有另一名未申请注销的启用超管，否则保持待处理。

::: warning 注销 ≠ 物理删除
历史标注、审核与评论通过 `user_id` 关联保留，注销后显示为「已注销用户」。
:::

## 标注偏好

账号级工作台默认值跨浏览器同步，修改即时生效。在工作台内被项目规范锁定的项显示为「项目锁定」；本页编辑的是账号基础值，不受单个项目锁定影响。完整字段、默认值与本机项见[工作台设置](../workbench/settings)。

<details>
<summary>账号级标注偏好字段速查</summary>

| 分类 | 字段 | 作用 |
| --- | --- | --- |
| 通用 | `leftWidthPct` / `rightWidthPct` | 左右边栏占比（10%–35%，默认 15%），与拖拽分隔条双向同步 |
| 通用 | `confirmDelete` / `recentClassesLimit` / `performanceTier` | 删除确认、最近类别数、缓存/抽稀档位（轻量/标准/激进） |
| 通用 | `crossFrameOverlayEnabled` / `K` / `Scope` | 邻帧框叠加开关、跨度与范围 |
| 通用 | `longTaskSampleRate` | PerformanceObserver 采样率（0–1），调试用 |
| 图片 | `smoothImage` / `cssImageFilter` / `controlPointsSize` / `autoFitOnResize` | 关闭平滑切像素级显示、隔离式影像增强滤镜（仅作用于底图不染色标注，失焦保存）、顶点半径（2–20px）、缩放自适应 |
| 视频 | `defaultPlaybackRate` / `largeFrameStep` / `autoFitOnResize` | 默认倍速、大步进帧数、缩放自适应 |
| 点云 | `pointSize` / `pointMaskSelectMode` / `neighborPointOverlay*` / `persistCameraView` / `colorize*` / `showDepthHint` / `showGrid` / `showAxisGizmo` / `cameraDamping` | 点径、分割默认模式、邻帧点云叠加与动态剔除、视角记忆、相机 RGB 上色、深度热力与辅助显示 |

</details>

## API 密钥

所有登录用户均可自助创建个人 API Key（接入 [SDK / CLI](/sdk/quickstart)）：

- **一次性明文**：创建或轮换后仅展示一次，离开后不可再查；轮换后旧 Key 立即失效，吊销不可恢复。
- **权限范围与有效期**：可选「完全访问（`*`）」或细粒度 scope（`annotations:read` / `annotations:write` / `predictions:read` / `datasets:read`），有效期可选 30/90/365 天、永不或自定义。

::: warning 权限边界（重要）
缺少 scope 返回 `403`，过期返回 `401`。但目前仅上述 4 个 scope 在对应路由强制校验——**未覆盖端点仍遵从你的账号角色，只勾读 scope 不等于全站只读隔离**。详见[API 鉴权指南](../../api/guides/auth#api-key)。
:::

## 我的反馈与通知偏好 {#通知偏好}

- **我的反馈**：仅只读展示当前账号最近 20 条 BUG 工单的编号、状态与严重度，查看详情或评论请用原反馈入口。
- **通知偏好**：按通知类型独立开关「接收通知」与「弹出提示」，与[工作台设置 → 通知](../workbench/settings#通知)共享配置。静音为全链路屏蔽——服务端在写表前拦截，不落库也不推 WS；关闭接收不会重置弹出选择，重新开启后恢复。完整类型表见[通知中心](./notifications)。

## 系统设置（仅 super_admin）

通用系统设置以**数据库覆盖**生效，不修改服务器 `.env`；恢复部署默认会删除数据库覆盖并回读当前运行环境值。每组独立保存，并用版本号做并发校验：若另一名管理员先保存，返回 `409` 且保留你的草稿，核对差异后可继续提交。

| 分组 | 设置键 | 约束与生效时机 |
| --- | --- | --- |
| 成员与邀请 | `allow_open_registration` / `invitation_ttl_days` (1–90) / `max_invitations_per_day` (1–1000) / `offline_threshold_minutes` (2–60) | 跨进程缓存约 30 秒传播；在线状态另需等每 2 分钟扫描，不会强制登出 |
| 邮件与访问地址 | `frontend_base_url` | 影响新发出的邀请与重置邮件链接 |
| 数据导入 | `dataset_import_max_files` / `dataset_import_max_total_bytes` / `task_create_sync_threshold` (`0` = 非空全异步) | 导入预算在 API 受理时固化快照，不影响已排队/重试中的任务 |
| 视频体验 | `video_chunk_warmup_lookahead` (`0` = 关闭预热) | 下次决策读取生效 |

- **SMTP 密码语义**：界面不回显密码，仅显示 `password_set`。不填 = 保留现值；填新值 = 替换；「清除密码」= 写入空密码覆盖（即使部署配了密码也不用）；需用「恢复部署默认」才回到部署密码。测试邮件由 Identity 执行器按**已保存**配置发送至当前账号邮箱，成功仅证明本次投递。
- **不在通用表单中的配置**：连接器主机白名单（`connector_host_allowlist`）由专属连接器设置管理；`SECRET_KEY`、`DATABASE_URL`、CAPTCHA、登录限流等留在环境变量中，见[环境变量参考](../../dev/reference/env-vars)。

### ML 服务认证与维护

- **范围**：仅列出 `ML_MANAGED_BACKEND_URLS` 中的可信地址（默认含 YOLO、ONNXTools、RapidOCR；Grounded-SAM2 / SAM3 需部署管理员显式加入），**不是**插件安装清单，出现不代表服务已运行。
- **认证同步**：「初始化 / 同步」会补齐私有凭据、校验认证并同步无认证/系统托管实例，保留已有手动 Token；未注册服务仅初始化凭据，不会自动注册或启用。系统托管仍发凭据，选 None 才不发。详见[模型服务接入、路由与认证](../../dev/concepts/ml-backend-routing-and-auth)。
- **镜像与容器维护**：依赖部署管理员先安装[宿主机维护程序](../../ops/deploy/ml-backend-maintenance)。更新时先拉取并核验固定镜像摘要（核验失败不停止原容器），再等待正常退出后重建。期间服务短暂不可用，内存缓存和空闲追踪会话会清空，持久权重与标注不受影响；容器健康不代表认证与实际推理已通过验收。
