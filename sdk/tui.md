---
title: yoao tui 终端运维台
audience: [dev]
type: reference
status: beta
last_reviewed: 2026-12-07
---

# yoao tui 终端运维台

`yoao tui` 面向 SSH / 服务器终端，提供 Projects、Datasets、Jobs、Training、ML Backends、看板与绩效 7 个视图；写操作严格限定为**项目导出、Job 软取消、失败项重试与导出包下载**（其余高风险运维走 `yoao` CLI）。支持 Textual 8.x（包依赖锁定主版本上界）。

```bash
python -m pip install --no-index --find-links /path/to/verified-wheelhouse 'yoao-sdk[tui]'
yoao tui
```

## 加载、轮询与容错策略

- **启动加载**：仅请求 Projects、`me()` 与 Jobs；Jobs 每 **3 秒**后台轮询。
- **按需懒加载**：Datasets、Training、ML Backends、看板、绩效首次切入时加载，再次切入读缓存，按 `r` 手动刷新；ML Backends 主表不做 N+1 轮询，仅进入 Backend 详情时订阅 1s WebSocket `/ws/ml-backend-stats`（离开即断开；鉴权失败不重连，瞬时错误指数退避，降级时保留 REST 快照）。
- **独立容错**：每视图独立保留最近成功数据与错误状态（`0 条` 与请求失败严格区分）；文本筛选防抖 300ms，新筛选重置游标历史栈并回到首页且丢弃过期请求结果。因服务端无统一排序参数，不支持列头本地排序。

## 主视图与下钻边界

| 视图 | 服务端筛选与分页 | 下钻与权限限制 |
| --- | --- | --- |
| **Projects** | `name` / `display_id`（不分页） | 详情含 Overview/Batches/Members/Jobs/Backends/Pools；Pools 只读（enable/drain/drift 走 CLI） |
| **Datasets** | `search` + `data_type`（50/页） | 详情含 Overview/Items（50/页只读）/Linked Projects |
| **Jobs** | `status` + `kind`（50/页） | 可软取消、重试失败项（可重试 kind 由服务端判定）、下载完成态导出包 |
| **Training** | 项目 UUID + 状态（20/页，不自动轮询） | 需平台管理角色；详情含 Overview/Telemetry/Logs（新 attempt 重置日志游标）；`cancelling`/`lost` 不代表释放 GPU；写操作走[`yoao learning`](./cli#yoao-learning) |
| **ML Backends** | 聚合缓存本地过滤（不分页） | 详情实时订阅 `/ws/ml-backend-stats`（GPU/显存/缓存/pool/预热） |
| **看板 / 绩效** | 12 周趋势；全员绩效需角色上下文 | 全角色先加载 `me_performance()`；`super_admin` 加载全员；`project_admin` 须用 `yoao dashboard people --project <id>` 指定项目 |

## 快捷键与窄终端适配

| 按键 | 动作 | 按键 | 动作 |
| --- | --- | --- | --- |
| `r` | 刷新当前视图 | `o` / `Enter` | 打开选中行详情 |
| `/` | 聚焦筛选栏 | `e` | Projects 发起导出 |
| `p` / `n` | 游标上一页 / 下一页 | `c` | Jobs 软取消 pending/running 任务 |
| `esc` | 清筛选 / 返回上级 | `q` | 返回 / 退出；`ctrl+p` 命令面板 |

- 破坏性确认框默认聚焦「取消」；服务端 `403`/`409`/`422` 仅在状态栏显示，不打印 traceback。
- 终端宽度 `< 100` 列自动切入 compact 布局（隐藏可由快捷键替代的次要按钮，DataTable 固定首列横向滚动，适配 `80×24`）。
