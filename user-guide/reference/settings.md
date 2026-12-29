---
audience: [annotator, reviewer, project_admin, super_admin]
type: reference
status: stable
last_reviewed: 2026-12-29
---

# 设置页

`/settings` 按独立路由拆分为个人资料（`/settings/profile`）、API 密钥（`/settings/apikeys`）、通知偏好（`/settings/notifications`）以及**高级设置（`/settings/system`，仅 `super_admin`）**；旧 `/settings?section=...` 链接自动重定向。个人资料与通知偏好与高级设置统一采用 `1040px` 表单宽度与「左说明 + 右控件」扁平分区布局。账号级标注偏好在工作台设置中维护，我的 BUG 反馈记录在问题反馈抽屉中查看。

## 个人资料与账号安全

- **头像**：支持 PNG / JPEG / WebP（≤ 2 MB），服务端按短边居中裁切缩放至 256×256；也可选 32 款内置像素头像。跨窗口并发修改可能冲突，刷新后重试避免覆盖；旧头像若缺少存储归属需重新上传，无法通过改存储配置恢复。
- **邮箱与角色**：均为只读，不可自助修改或升级。
- **密码规则**：至少 8 位，必须同时包含大写字母、小写字母与数字。管理员重置生成的临时密码会在登录后强制先改密。
- **退出其他设备**：仅撤销其他浏览器/设备的登录会话，**不会**吊销个人 API 密钥。
- **申请注销账号**：写入冷静期（7 天，期间可撤销）；管理员临时停用/恢复账号不会自动撤销该申请。若申请人是超级管理员，申请及到期执行前均要求系统至少还有另一名未申请注销的启用超管，否则保持待处理。
- **个人桌面版运行诊断与未保存拦截**：桌面客户端在账户菜单额外提供「桌面诊断与信息」，可复制脱敏运行诊断报告、重置硬件图形模式、通过 HTTPS 更新源检查更新并查看卸载数据保护说明（卸载默认保留用户数据，永不删除授权原图文件夹）。设置页有未保存改动时，关闭窗口或退出应用会先提示确认。

::: warning 注销 ≠ 物理删除
历史标注、审核与评论通过 `user_id` 关联保留，注销后显示为「已注销用户」。
:::

## 标注偏好

账号级工作台默认值跨浏览器同步，在[工作台设置](../workbench/settings)中修改并即时生效。在工作台内被项目规范锁定的项显示为「项目锁定」；修改账号基础值不影响单项目锁定策略。完整字段、默认值与本机项见[工作台设置](../workbench/settings)。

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
- **通知偏好**：按通知类型独立开关「接收通知」、「弹出提示」与已绑定的外部通知渠道推送，与[工作台设置 → 通知](../workbench/settings#通知)共享配置。静音为全链路屏蔽——服务端在写表前拦截，不落库也不推 WS；关闭接收不会重置弹出选择，重新开启后恢复。外观主题与外部通知渠道绑定管理见插件市场（`/plugins`），完整类型表见[通知中心](./notifications)。

## 系统设置（仅 super_admin）

通用系统设置以**数据库覆盖**生效，不修改服务器 `.env`；恢复部署默认会删除数据库覆盖并回读当前运行环境值。修改采用乐观版本锁并发校验：若另一名管理员先保存，返回 `409` 且保留草稿。

高级设置控制台统一收纳 **37 项运行时动态参数**、11 个内置格式家族启停治理、存储连接器白名单、托管模型维护以及 **47 项只读脱敏部署基线**（供核对当前生效环境值，不回显密钥；插件安全档位与运行就绪态仅只读展示，不再维护插件出网白名单）：

| 域 | 覆盖的运行时可调参数 | 关键约束与生效时机 |
| --- | --- | --- |
| 成员、登录与安全 | `allow_open_registration`、`require_email_verification`、`invitation_ttl_days` (1–90)、`max_invitations_per_day` (1–1000)、`offline_threshold_minutes` (2–60)、`access_token_expire_minutes` (15–43200)、`login_captcha_threshold` (1–100)、`login_failed_window_seconds` (60–86400)、`turnstile_enabled` | 跨进程缓存约 30 秒传播；令牌有效期仅影响新签发/刷新令牌；开启 Turnstile 前须部署 `TURNSTILE_SECRET_KEY` |
| 邮件、访问地址与通知 | `frontend_base_url`、`smtp_*`、`notification_channel_verify_rate_limit_per_minute` (1–60) | 影响新发邮件链接与单用户单渠道验证限流 |
| 数据导入与建题 | `dataset_import_max_files`、`dataset_import_max_total_bytes`、`task_create_sync_threshold` (`0` = 非空全异步) | 导入预算在 API 受理时固化快照，不影响已排队/重试任务 |
| 超大图金字塔 | `image_pyramid_auto_generate`、`image_pyramid_retry_cooldown_seconds`、`image_pyramid_url_expiry_seconds`、`image_pyramid_asset_url_batch_max`、`image_pyramid_gc_grace_hours` | 控制自动建塔、失败冷却、签名 URL 有效期与回收宽限 |
| 视频与逐帧预标 | `video_chunk_warmup_lookahead`、`video_frame_cache_ttl_days`、`video_chunk_cache_ttl_days`、`video_segment_lock_ttl_seconds`、`tracker_soft_time_limit_seconds`、`frame_preannotate_{max_frames,chunk_size,max_boxes_per_frame,segment_soft_time_limit_seconds}` | 超时与预标预算仅影响新受理/新派发作业 |
| 模型、训练与审计 | `ml_health_timeout` (2–120s)、`training_heartbeat_timeout_seconds` (30–600s)、`audit_retention_months` (1–120)、`task_events_async` | 影响运行中探活、训练失联判定、审计保留边界与工时事件写入模式 |
| 插件安全档位（只读） | `PLUGIN_SECURITY_PROFILE`（`default` / `strict`）与 `TRUSTED_INTERNAL_NETWORKS`（仅 `strict` 展示） | 部署级环境变量控制；系统设置仅保留存储连接器主机白名单（`CONNECTOR_HOST_ALLOWLIST`） |

- **SMTP 密码语义**：界面不回显密码，仅显示 `password_set`。不填 = 保留现值；填新值 = 替换；「清除密码」= 写入空密码覆盖（即使部署配了密码也不用）；需用「恢复部署默认」才回到部署密码。测试邮件由 Identity 执行器按**已保存**配置发送至当前账号邮箱，成功仅证明本次投递。
- **仅限环境变量的配置**：`SECRET_KEY`、`YOAO_MASTER_KEY`、`DATABASE_URL`、`TURNSTILE_SECRET_KEY` 等密钥与部署拓扑参数留在环境变量或私有密钥文件中（非敏感基线可在部署基线只读核对），完整清单见[环境变量参考](../../dev/reference/env-vars)。

### 推理服务认证与维护 {#ml-服务维护}

在[插件市场](/plugins/manage/inference-install)管理推理插件与直连服务的凭据。接入、激活和项目启用分别检查。

- **范围**：面向本机 Compose 启用的五个官方服务（Grounded-SAM2、SAM3、YOLO、ONNXTools、RapidOCR），依赖部署管理员先安装[宿主机维护程序](../../ops/deploy/ml-backend-maintenance)。服务令牌统一经插件 `YOAO_PLUGIN_TOKEN_FILE` 与模型市场注册表管理，详见[模型服务接入、路由与认证](../../dev/concepts/ml-backend-routing-and-auth)。
- **镜像与容器维护**：更新时先拉取并核验固定镜像摘要（核验失败不停止原容器），再等待正常退出后重建。期间服务短暂不可用，内存缓存和空闲追踪会话会清空，持久权重与标注不受影响；容器健康不代表认证与实际推理已通过验收。
