---
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 局域网生产部署：复用基础设施，隔离业务数据

`docker-compose.lan-prod.yml`（默认项目名 `yoao-production`，原旧名 `aap-production` 已更名；**单独使用，不叠加 `docker-compose.yml` / `docker-compose.prod.yml`**）复用既有 PostgreSQL、S3 兼容对象存储（RustFS / MinIO）与已通过插件市场接入的推理服务，隔离生产库 `annotation_production`、十个 `prod-` 桶、独立 `redis-production`（Redis Pub/Sub 不按逻辑 DB 隔离，[Redis 说明](https://redis.io/docs/latest/develop/pubsub/)）、独立 DuckDB 卷及 Caddy HTTPS 入口（Web `3030`、API `8080`）。

- 默认 API 内嵌 Identity、Notifications socket、Workspace、Labeling 类目与 Assets Catalog；GPU Worker 并发初始为 1，`GPU_ARBITER_MODE=observe` 且 `GPU_ARBITER_ROLLOUT_ENABLED=false`（禁止对同一批共享模型开启第二个 `enforce` 控制面）。

## 1. 准备 `.env.production`（权限 `0600`）

| 变量 | 设置 |
| --- | --- |
| `YOAO_IMAGE_TAG` / `LAN_BIND_IP` | 本次镜像标签（留上一版回退）/ 固定局域网 IPv4（勿用 `0.0.0.0`） |
| `YOAO_SHARED_NETWORK` / `YOAO_PRODUCTION_STATE_DIR` | 基础设施共享 Docker 网络 / `0700` 宿主绝对路径 |
| `ENVIRONMENT` / `DEBUG` / `E2E_SEED_ENABLED` / `ALEMBIC_AUTO_UPGRADE` | `production` / `false` / `false` / `false` |
| `DATABASE_URL` / `REDIS_URL` | 新应用角色连接 `annotation_production` / `redis://redis-production:6379/0` |
| `S3_ENDPOINT` / `S3_USE_SSL` / `S3_PUBLIC_URL` / `ML_BACKEND_STORAGE_HOST` | `rustfs:9000` / `false` / `/minio` / `rustfs:9000` |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | 仅限 10 个生产桶的新凭据 |
| `GPU_ARBITER_MODE` / `GPU_ARBITER_ROLLOUT_ENABLED` | `observe` / `false` |
| `FRONTEND_BASE_URL` / `CORS_ALLOW_ORIGINS` | `https://<LAN_BIND_IP>:3030` / 同 origin JSON 数组 |
| `SECRET_KEY` / `ALLOW_OPEN_REGISTRATION` | 强随机密钥（可选 `IDENTITY_EMBEDDED_SIGNING_SECRET(_FILE)`） / `false` |
| `YOAO_DATA_DIR` | 宿主机数据根，默认 `./data`。与开发环境同机时，指定独立的生产目录，例如 `/srv/yoao-production/data`，避免共享根密钥、部署凭据和训练槽位。 |
| `YOAO_MASTER_KEY` / `YOAO_MASTER_KEY_FILE` | 新装默认在宿主机 `<YOAO_DATA_DIR>/keys/master.key` 保存根密钥，仅 API 可读。外管只选一种来源。[配套备份与恢复](/ops/upgrade-guide#master-key-cutover) |
| `PLUGIN_SECURITY_PROFILE` / `TRUSTED_INTERNAL_NETWORKS` | 默认 `default`（放行回环与 RFC1918 私网、阻断公网 HTTP/元数据/重定向）；需高隔离时设为 `strict` 并显式配置受信任内网 CIDR 列表 |
| 插件进程凭据 | 启动时自动分配，不写入 `.env.production`。默认 Worker 只读调度凭据和通知解密密钥；GPU 与 CPU 推理 Worker 只读输入通道凭据；独立 Inference 只读推理解密密钥。Beat 不接收插件凭据。非 root 部署器只读自己的部署凭据。 |
| `YOAO_RUNTIME_CONFIG` | 无 Docker 宿主机可移植运行模式（`scripts/ops/yoao-host.py`）显式指定程序、数据、缓存、临时目录与监听端口 |
| `JOBS_{DISPATCH,PUBLICATION}_DATABASE_URL_FILE` | `$YOAO_PRODUCTION_STATE_DIR` 下单行 `postgresql://` 文件路径 |

- `.env.production` **禁放 `MIGRATION_DATABASE_URL`**；将迁移连接写入 `$YOAO_PRODUCTION_STATE_DIR/migration-database-url`（`0400`），仅一次性 `migrate` 容器挂载。自定义 S3/SFTP 密钥只配给[独立 Source](./docker-compose#source-registered-io)。
- 十个桶变量固定为 `prod-{annotations,datasets,bug-reports,media-cache,audit-archive,import,export,avatars,training,accepted-inputs}`（改名须同步 `infra/docker/Caddyfile.lan-prod` 与 MinIO 策略）。

LAN Compose 将 `duckdb` 命名卷挂到 `/var/lib/yoao/analytics`，容器内 `DUCKDB_PATH` 固定为 `/var/lib/yoao/analytics/analytics.duckdb`（Worker 写入，API 只读）。插件队列使用独立的 `plugin_control_state` 卷；官方与第三方 stdio 格式适配器制品使用独立的 `format_adapter_artifacts` 命名卷（`FORMAT_ADAPTER_ARTIFACTS_DIR=/var/lib/yoao/format-adapter-artifacts`，`api` 读写挂载、`celery-worker` 与 `celery-worker-export` 只读挂载，且三者启用 `seccomp:unconfined` 与 `apparmor:unconfined` 支持容器内 `bwrap` 沙箱）。上述命名卷均不在宿主机的 `YOAO_DATA_DIR` 下，见[目录与挂载表](./ml-backend-maintenance#artifact-paths)。

## 2. 初始化独立数据库与对象存储

```sql
CREATE ROLE anno_prod_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE anno_prod_app LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE yoao_asset_cleanup_client LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE anno_prod_jobs_dispatch LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE anno_prod_jobs_publication LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT anno_prod_app TO anno_prod_owner WITH INHERIT TRUE, SET TRUE;
CREATE DATABASE annotation_production OWNER anno_prod_owner;
REVOKE ALL ON DATABASE annotation_production FROM PUBLIC;
GRANT CONNECT ON DATABASE annotation_production TO anno_prod_app;
```

用 `\password` 交互设密；S3 管理员（RustFS `rc` 或 MinIO `mc`）预建 10 空桶、对 `prod-accepted-inputs` 启用 versioning（`Enabled`），并给新应用账号附加 `infra/docker/lan-production-minio-policy.json`。若另启用 Native 金字塔保存输出，须创建独立账号附 `infra/docker/native-source-minio-policy.json` 并满足[Native 目标资格](storage-candidate-poc.md#native-输出目标的单独资格)与[图片金字塔运行手册](../runbooks/image-pyramid.md#native-签名与保存输出配置)（保留显式 multipart abort/分片读拒绝，见[动态保存目标与 Native 清理](../runbooks/image-pyramid.md#动态保存目标与-native-清理)）。

## 3. 构建、迁移、授权与启动 {#lan-cold-start}

```bash
docker compose --env-file .env.production -f docker-compose.lan-prod.yml config --quiet
docker compose --env-file .env.production -f docker-compose.lan-prod.yml build api web
docker compose --env-file .env.production -f docker-compose.lan-prod.yml up -d redis-production
docker compose --env-file .env.production -f docker-compose.lan-prod.yml run --rm migrate

# 1. 普通应用授权（每次迁移——包括 0003/0004 插件图标迁移——后重放；核对运行 LOGIN 对私表/列/分区/MV/序列零有效权限，且不可直接读删 public.project_task_views）
psql -X -v ON_ERROR_STOP=1 -U anno_prod_owner -d annotation_production \
  -v expected_database=annotation_production -v application_role=anno_prod_app \
  -v migration_role=anno_prod_owner -v asset_cleanup_role=yoao_asset_cleanup_client \
  -f infra/docker/pg-lan-production-grants.sql

# 2. Jobs 恢复授权
psql -X -U anno_prod_owner -d annotation_production \
  -v grant_recovery=1 -v expected_database=annotation_production \
  -v migration_role=anno_prod_owner -v application_role=anno_prod_app \
  -v dispatch_role=anno_prod_jobs_dispatch -v publication_role=anno_prod_jobs_publication \
  -f infra/docker/pg-jobs-grants.sql

# 3. Insights 日统计刷新授权（创建无成员 anno_prod_insights_refresh，配 INSIGHTS_REFRESH_DATABASE_URL_FILE）
psql -X -v ON_ERROR_STOP=1 -U anno_prod_owner -d annotation_production \
  -v grant_insights_refresh=1 -v expected_database=annotation_production \
  -v migration_role=anno_prod_owner -v refresh_role=anno_prod_insights_refresh \
  -f infra/docker/pg-platform-grants.sql
```

另按[媒体执行角色](./docker-compose#media-executor-provisioning)完成视频 / 图片执行 LOGIN 授权并配 `ASSETS_CELERY_{VIDEO,IMAGE}_DATABASE_URL_FILE`，然后拉起常驻服务并按[首个管理员](./docker-compose#_4-3-首个-super-admin-bootstrap-admin)初始化超管（勿跑开发 seed）：

```bash
docker compose --env-file .env.production -f docker-compose.lan-prod.yml up -d --wait
docker compose --env-file .env.production -f docker-compose.lan-prod.yml ps celery-worker-jobs-recovery celery-beat api web gateway
```

## 4. 信任 HTTPS 根证书与验收

导出 Caddy 公共根证书分发并核对指纹（绝不分发 CA 私钥；Windows 装至「受信任的根证书颁发机构」，macOS 钥匙串始终信任，Ubuntu 复制到 `/usr/local/share/ca-certificates/` 后 `sudo update-ca-certificates`）：

```bash
docker compose --env-file .env.production -f docker-compose.lan-prod.yml cp \
  gateway:/data/caddy/pki/authorities/local/root.crt ./aap-root.crt
openssl x509 -in aap-root.crt -noout -subject -fingerprint -sha256
```

- 入口：`https://<IP>:3030/api/v1`（浏览器同源）、`https://<IP>:8080/api/v1`（直连 API），两者均拦截 `/metrics` 与 `/api/v1/internal`，上传上限 8 GiB。Web 构建保留 `patches/` Sonner CSP nonce 补丁。
- 停止仅用 `docker compose --env-file .env.production -f docker-compose.lan-prod.yml stop`（禁止 `down -v`）。备份涵盖生产库、10 桶、配置、迁移凭据、连接加密密钥与 `caddy_data` CA 卷（演练见[一致备份演练](./storage-recovery)）。

## 5. 容器健康恢复定时器

`scripts/ops/production-health-recover.py`（默认项目 `yoao-production`）+ `infra/systemd/yoao-production-health.{service,timer}` 每 2 分钟巡检默认 LAN 拓扑（连续 3 次异常重启单个容器，单服务冷却 15m、每小时 ≤3 次，不适用于叠加 split 服务的项目；开发机另用[开发定时重启](./development#development-restart)）：

```bash
# 复制脚本至 ~/.local/lib/ai-annotation-platform/production-health-recover.py、根证书至 ~/.local/state/ai-annotation-platform/production-health/root.crt
/usr/bin/python3 ~/.local/lib/ai-annotation-platform/production-health-recover.py \
  --project-dir /absolute/path/to/ai-annotation-platform \
  --state-dir ~/.local/state/ai-annotation-platform/production-health \
  --ca-file ~/.local/state/ai-annotation-platform/production-health/root.crt --check

# 安装用户级 systemd 单元至 ~/.config/systemd/user/ 后启用
loginctl enable-linger "$USER"
systemctl --user daemon-reload
systemctl --user start yoao-production-health.service
systemctl --user enable --now yoao-production-health.timer
systemctl --user list-timers yoao-production-health.timer
journalctl --user -u yoao-production-health.service -n 40 --no-pager
```

计划维护 / 停止前先挂维护锁再操作：

```bash
touch ~/.local/state/ai-annotation-platform/production-health/maintenance
flock ~/.local/state/ai-annotation-platform/production-health/health.lock true
# 执行部署或 stop
rm ~/.local/state/ai-annotation-platform/production-health/maintenance
~/.local/bin/ai-annotation-platform-restart --check
```

彻底停用：`systemctl --user disable --now yoao-production-health.timer`。旧拆分升级先看[升级门禁](../upgrade-guide#split-topology-upgrade)。
