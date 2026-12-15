---
audience: [dev]
type: reference
status: stable
last_reviewed: 2026-12-15
---

# 推理性能监控

管理页 `/admin/health?tab=performance` 显示推理服务的真实快照。超级管理员和项目管理员订阅同一个全局流。页面内的机器筛选不会限制服务端的数据范围。

## 数据来源

1. 前台性能视图订阅 `/ws/ml-backend-stats`。API 校验管理员身份，在 Redis 注册该连接的独立租约。
2. Celery 按秒调度 `publish_ml_backend_stats`。没有存活租约就不探测。推理服务按端点和认证上下文分组，每个端点只读一次 `/health`。
3. 发布任务向 `ml-backend-stats:global` 发送快照。API 在投递前复核权限。切走、隐藏页面或登出会关闭连接；失联租约自行过期。

## 如何识别共享硬件

`physical_key` 表示端点及认证上下文。同一端点的多个注册名称在 `bindings` 中列出。两个容器即使部署在同一台机器上，也有各自的端点和负载。

宿主机由部署内的 `node_id` 标识。发布端自动过滤已退役或未启用的插件实例（迁移 `bo0556`），将观测到的 GPU 或 MIG UUID 与 `GPU_ARBITER_RESOURCES_JSON` 中的节点匹配；远端受管 GPU 节点无法直接匹配时可回退至权威宿主机归属。对于 CPU 服务和未登记的设备，可用 `ML_STATS_BACKEND_NODES_JSON` 将注册 UUID 显式映射到节点。来源不符或匹配多台机器时，快照不认定节点；机器名、IP、GPU 型号和容器内编号都不是硬件身份证明。

设备 UUID 相同的服务共用一组整卡曲线。每帧只取一份有效读数，优先最新采样时间，时间相同按后端 ID 选择。MIG 利用率和显存按分区显示；没有父卡读数时不推算功耗或整卡容量。服务展开行保留源端点、容器 CPU/内存、进程显存和模型状态。

官方推理插件以 `gpu_info.uuid_source: "observed"` 标记从 NVML 读取的 UUID（`yoao_plugin_sdk.inference.runtime.perf_hud.NvmlPerfHudCollector` 在缺少 Python NVML 绑定时支持显式传入 `allow_nvidia_smi_fallback=True` 按绑定 UUID 回退至 `nvidia-smi` 采样，例如 RapidOCR CUDA）。旧插件可能原样回传部署选择器；只有选择器而没有观测证据时，设备不计入总数。升级采集 SDK 后再构建和部署插件镜像，容器 CPU 与内存才来自各自的 cgroup：CPU 单核满载为 100%，多核可超过 100%；内存是 cgroup 计费内存占可见硬限制的比例，未设限时以物理内存为分母。两者都不是整机负载。

## 采样边界

页面保留最近 60 份实际快照。连接成功、收到心跳、收到空快照是三种不同情况；缺测不填零。断线时保留带时间的快照供排查，明确鉴权失败时清除数据。需要长期历史时使用 [Prometheus 与 Grafana](../../ops/observability/)。

浏览器诊断独立于推理快照。只有展开且页面在前台时才采集页面 FPS、JS 堆和长任务。上次工作台任务的标注数来自该任务的会话样本，不代表当前页面帧率。

操作说明见[系统监控](../../user-guide/superadmin/system-monitoring)，帧字段见 [WebSocket 协议](../reference/ws-protocol)。
