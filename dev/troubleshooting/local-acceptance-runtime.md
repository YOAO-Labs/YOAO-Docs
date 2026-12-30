---
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-11-12
---

# 本地验收运行时踩坑

归档隔离工作树真实浏览器/容器验收中的运行时约束（**症状 → 根因 → 当前约定**）。CI runner 问题见[CI 服务依赖踩坑](./ci-flaky-services)。

## 速查表

| 症状                                                             | 节  |
| ---------------------------------------------------------------- | --- |
| `AttributeError: module 'os' has no attribute 'pidfd_open'`      | §1  |
| 旧 PID 被复用后仍被当作同一进程清理                              | §2  |
| 队列看似为空却判非空（`raster_queue_not_empty`）                 | §3  |
| 接入新网络后既有 Redis/PostgreSQL 连接断开                       | §4  |
| `could not find an available, non-overlapping IPv4 address pool` | §5  |
| 受限 worker 容器启动即以 139（SIGSEGV）退出                      | §6  |
| Uvicorn 优雅关闭后退出码为 `-15`                                 | §7  |
| `mc` 退出 0 但操作实际被拒或未生效                               | §8  |
| `OSError: AF_UNIX path too long`                                 | §9  |
| 容器访问宿主 `localhost` 端口被拒                                | §10 |
| 本地 Playwright 被 15 分钟总期限截断                             | §11 |
| `pg_restore` 超时并留下活跃连接阻断清理                          | §12 |
| Playwright 结束时杀掉 esbuild 子进程                             | §13 |
| 后一个 Playwright 项目删掉前一个项目的 trace                     | §14 |
| 8K 编辑通过但 Native 高清瓦片被 CORS 拦截                        | §15 |
| 插件探活成功，固定图片试跑失败                                  | §16 |

## 1. Python 3.12 缺少 `os.pidfd_open`

- **根因**：本机内核支持 pidfd，但所用 Python 3.12 解释器未绑定 `os.pidfd_open` / `signal.pidfd_send_signal` / `os.P_PIDFD`。
- **约定**：统一用 `scripts/linux_pidfd.py` 通过 `ctypes` 调 `pidfd_open`(434) / `pidfd_send_signal`(424) 与 `waitid(P_PIDFD)`，不退化为轮询 `ps`/`kill -0`。

## 2. 进程身份必须使用内核出生身份

- **根因**：`ps lstart` 受 locale 与时钟漂移影响，PID 可复用。
- **约定**：`scripts/worktree_runtime.py::process_handle()` 记录 `start_ticks`（`/proc/<pid>/stat` 第 22 字段）与 `boot_id`（`/proc/sys/kernel/random/boot_id`）；`process_matches()` 要求出生身份、scope 与命令摘要全匹配，缺字段直接拒绝清理。

## 3. Redis 队列空闲判定

- **根因**：Kombu 残留 `_kombu.binding.*` 集合，已封存 worker 残留带 TTL 的 `celery:hb:*`，均非待处理工作。
- **约定**：`scripts/run_raster_fault_e2e.py::require_broker_idle()` 用只读 Lua 脚本仅放行 `_kombu.binding.*`（`set`）与本 run `celery:hb:*`（`PTTL > 0` 纯整数）；其余键均拒绝并转储元信息，绝不 `FLUSH`。

## 4. 接入新网络断掉已有连接

- **根因**：`docker network connect` 默认网关优先级可能改变已有连接的默认路由。
- **约定**：接入临时网络显式加 `--gw-priority -1`：`docker network connect --gw-priority -1 <network> <container>`（见[模块边界定向验收](../testing#module-boundary-acceptance)）。

## 5. Docker 默认地址池耗尽

- **根因**：历史失败验收未退役专属 bridge 网络。
- **约定**：网络带 owner 标签（`org.aap.acceptance` / `org.yoao.worktree-owner` + 唯一 ID），`docker network inspect` 核对唯一 IPAM 后由同 owner 精确删除；按标签清理已退役网络，不改 daemon 地址池。

## 6. PID 受限容器内的 OpenBLAS 线程爆炸

- **根因**：OpenBLAS 默认按宿主 CPU 核数起线程，在 1 CPU / 64 PID 容器超预算触发 SIGSEGV（139）。
- **约定**：显式设置 `OPENBLAS_NUM_THREADS=1`（见 `workspace_import_cli_helpers.py`、`workspace_worker_assembly_helpers.py`、`identity_module_assembly_helpers.py`）。

## 7. Uvicorn 优雅关闭后的 `-15`

- **根因**：Uvicorn 排空后重抛 SIGTERM，负退出码本身无法区分优雅退出与强杀。
- **约定**：以 `lifespan_shutdown=True` 且 `descendants_drained=True` 为准（见 `scripts/raster_api_process.py`、`scripts/worktree_resources.py`），诊断先看 disposition 字段再看退出码。

## 8. `mc` 退出码 0 也可能是拒绝

- **根因**：`mc --json` 部分拒绝路径退出码仍为 0，错误写在 JSON `status` / `error.cause.error.Code`。
- **约定**：解析结构化 JSON，要求 `returncode == 0 and value["status"] == "success"`，缺失校验 `XMinioAdminNoSuch*`（见 `scripts/fixture_store.py::_native_iam_info`、`scripts/fixture_native_business.py::_mc_output`）。

## 9. `AF_UNIX path too long`

- **根因**：Unix domain socket 路径上限 ~108 字节，工作树 `TMPDIR` 过长会溢出。
- **约定**：控制 socket 固定建在 `/tmp` 短路径子目录并核验归属（见 `scripts/fixture_inference_services.py`、`scripts/run_raster_fault_e2e.py`）。

## 10. 容器访问宿主 loopback 被拒

- **根因**：宿主服务仅绑 `127.0.0.1` 时，容器经 bridge 网关访问不属于 loopback。
- **约定**：绑定至已核验的私有 bridge 网关地址（`fixture_provider_host()`），不用回环；ML Backend 注册规则见[容器网络与 loopback 限制](./container-networking)。

## 11. 继承的 `CI=true` 触发 15 分钟截断

- **根因**：`apps/web/playwright.config.ts` 按 `Boolean(process.env.CI)` 启用 `globalTimeout: 15 * 60_000` / `maxFailures: 1` / `preview`，壳层残留 `CI=true` 会被透传（见 [E2E README](https://github.com/YOAO-Labs/YOAO/blob/dev/apps/web/e2e/README.md)）。
- **约定**：本地运行前显式 `unset CI GITHUB_ACTIONS`，不要拉长 15 分钟超时。

## 12. 整库 `pg_restore` 超时留半成品与连接

- **根因**：逐语句恢复在大表建索引阶段超时会遗留半成品与活跃会话，阻断后续清理。
- **约定**：统一加 `--single-transaction --exit-on-error`（见 `test_identity_recovery.py`、`test_video_restore_native.py`、`test_identity_module_assembly_live.py`），要么整库提交要么干净回滚。

## 13. Playwright `gracefulShutdown` 误杀 esbuild

- **根因**：进程组 SIGTERM 一并杀死 Vite 派生的 esbuild 子进程。
- **约定**：`scripts/raster_web_process.py` 经 stdin 管道发 `close` 给 `apps/web/scripts/raster-vite.mjs`，等 `await server.close()`、pidfd 退出与后代排空；未结算保留 `_unsettled_web_servers`。

## 14. 后一个浏览器项目覆盖前一个项目的 trace

- **根因**：共用默认 `test-results` 时后启动项目会清空目录（`preserveOutput: "always"` 不跨运行保护）。
- **约定**：源码级 Worker 独立输出至 `test-results/browser-integration`，不合并 `--output`。

## 15. 8K 编辑通过但 Native 高清瓦片被 CORS 拦截

- **根因**：逐 run `fixture_native_output_proxy.py` 须对非凭据 GET/HEAD + Range/If-Range 返回 CORS 头（`scripts/fixture_native_playwright.py::_proxy_child`），且不跳过签名 capability、成员身份或物理关闭校验。
- **验收**：首开与重载后均须观测当前路由存在可见瓦片、已解码保留字节 > 0、目标覆盖率 = 1、瓦片错误/重试 = 0 且无 console/page error。

## 16. 插件探活成功，固定图片试跑失败

探活成功只能说明平台能访问插件。按部署任务记录区分以下情况：

- `plugin_asset_unapproved`：核对当前安装、镜像摘要和模型规格的授权。无权重的容器模型也需要显式批准对应的无资产选择。
- `Unable to read task image`：从插件所在容器或进程检查能否访问 `ML_BACKEND_STORAGE_HOST`，并核对媒体主机白名单。宿主机的回环地址不是容器的回环地址。不要替换已签名 URL 的主机名或记录完整查询串。
- `401 route admission rejected`：先核对路由绑定和安装身份，再同时比较签发端、容器宿主和虚拟机时钟。客机慢不到一秒也可能使请求在签发时间之前到达。同步时钟后重新试跑，不要关闭路由校验。

## 诊断 macOS 宿主机转发 {#host-forwarding-diagnostics}

使用含 `/opt/venv/bin/python` 且可由 UID `10003` 运行的不可变 Docker Python 镜像，在仓库根目录执行：

```bash
python3 scripts/verify_docker_host_forwarding.py \
  --image "$HOST_FORWARDING_IMAGE_ID" \
  --output .worktree/host-forwarding-diagnosis.json
```

仅建临时网络/容器/监听器，不连业务库；`diagnosed_not_repaired` + 非零退出码表示复现问题。需本机 TCP 元数据时先交互 `sudo -v` 再加 `--host-trace` 并换新输出路径。

## 相关

- [CI 服务依赖踩坑](./ci-flaky-services) · [容器网络与 loopback 限制](./container-networking) · [Docker rebuild vs restart](./docker-rebuild-vs-restart)
