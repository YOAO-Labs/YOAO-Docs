---
title: 生产部署（Docker Compose）
audience: [ops]
type: how-to
status: stable
last_reviewed: 2026-12-29
---

# 生产部署（Docker Compose）

本页覆盖叠加 `docker-compose.prod.yml` 的整栈生产部署（API / Web 容器化，复用基础 Compose 的 PostgreSQL / Redis / RustFS（S3 兼容）/ Celery）。若需保留开发环境并另建隔离生产库与 HTTPS 3030/8080 入口，使用[局域网生产部署](./lan-production)；本地开发见[开发部署](./development)；网络与端口暴露见[网络安全](./network-security)。

## 1. 拓扑

<ExcalidrawDiagram
  src="/diagrams/ops/deploy/production-compose-topology.svg"
  alt="整栈生产的入口、API、Web、Celery 消费者、私有数据面、可选模型后端和监控拓扑"
  caption="Docker Compose 生产拓扑与网络边界"
/>

- **Celery Beat 必须单实例**：多实例会重复触发定时任务，缺失则审计归档、推理性能快照、ML 健康探测等不会定时执行。
- 默认部署不启动按操作拆分的容器（Workspace、Labeling 类目与 Assets 目录沿用 API 事务，视频最终写入留在 tracker worker）。旧拆分拓扑先看[升级门禁](../upgrade-guide#split-topology-upgrade)。最小资源：1 台 4C8G + 独立 PG 实例。

### 默认进程、可选服务与凭据 {#module-process-selection}

完整进程清单与核心模块边界见[核心模块边界与按需部署](../../dev/concepts/module-deployment#deployment-convergence)。
- 默认必需独立 [Jobs 恢复身份](#jobs-recovery-provisioning)与[媒体执行角色](#media-executor-provisioning)；普通应用、恢复、维护与迁移连接不可互换。
- Inference 执行 / 健康 / 探测 / 路由共用私网 `inference:8768`，各用途 bearer、窄 DSN 与签名身份独立（`registry_ingress` 能力已按 ADR-0221 移除，推理服务统一通过插件市场安装或直连）。
- 官方与第三方 stdio 格式适配器制品存放在 `format_adapter_artifacts` 命名卷（`FORMAT_ADAPTER_ARTIFACTS_DIR=/var/lib/yoao/format-adapter-artifacts`），`api` 读写挂载、`celery-worker` 与 `celery-worker-export` 只读挂载，且三者配置 `seccomp:unconfined` 与 `apparmor:unconfined` 以支持容器内 `bwrap` 离线沙箱。

#### 自定义连接器的 Source 边界 {#source-registered-io}

使用已登记自定义 S3/SFTP 时启用 `infra/compose/docker-compose.assets-source.yml` 的 `assets-source`（内建 MinIO / 受控目录 / 站点 Agent 不额外启服务）。先迁移并安装普通授权，再创建无成员、无私表权限的 Source LOGIN 并以迁移身份授权：

```bash
psql -X "$MIGRATION_PSQL_URL" -v expected_database="$DB_NAME" \
  -v assets_source_saved_io_login="$SAVED_IO_LOGIN" \
  -f infra/docker/pg-assets-source-saved-io-grants.sql
```

- 普通调用方经私网 `ASSETS_SOURCE_URL` 访问，仅挂载所需作用域令牌（宿主 `ASSETS_SOURCE_CLIENT_{READ,WRITE,CLEANUP,CONNECTIONS}_TOKEN_FILE` → 容器 `ASSETS_SOURCE_SAVED_IO_*` / `ASSETS_SOURCE_CONNECTIONS_TOKEN_FILE`）；Source 独占 `ASSETS_SOURCE_SAVED_IO_DATABASE_URL[_FILE]`、连接器加密 key、主机白名单与 SFTP 公钥。`ASSETS_SOURCE_SAVED_IO_CUTOVER_TOKEN[_FILE]` 仅给 Source 与获准 CLI（明文与 `_FILE` 二选一，未选变量须移除）。
- Source overlay 的 `ASSETS_SOURCE_NETWORK` 默认 `default`（LAN 叠加设 `shared`，不发布宿主 8767）。准备独用暂存目录 `install -d -o 10003 -g 10003 -m 0700 "$scratch"` 赋 `ASSETS_SOURCE_SAVED_IO_SPOOL_DIR`（勿用 tmpfs，可用空间须大于 `ASSETS_SOURCE_SAVED_IO_MAX_UPLOAD_BYTES`，默认 `68719476736` / 64 GiB）。
- 启用 `infra/compose/docker-compose.assets-import.yml` 时，Importer 与 Source 加入同一 `ASSETS_SOURCE_NETWORK`，指向 `http://assets-source:8767`（见[持久连接器导入](../../api/guides/assets-source#持久连接器导入)）。

#### 独立 Notifications 发布者 {#notification-publisher-split}

仅在要求独立进程独占 `notify:*` PUBLISH 权限时启用：准备 `NOTIFICATION_PUBLISH_DATABASE_URL_FILE`（`yoao_notification_publish_client`）、`NOTIFICATION_PUBLISH_REDIS_URL_FILE`（只发 ACL）、`NOTIFICATION_SUBSCRIBE_REDIS_URL_FILE`（只订 ACL）与 `NOTIFICATION_PUBLISH_API_TOKEN_FILE`，确保通用 `REDIS_URL` 无 `notify:*` 权限：

```bash
docker compose --env-file .env.production \
  -f docker-compose.lan-prod.yml -f infra/compose/docker-compose.notifications-publisher.yml \
  up -d --build --wait notifications-publisher api celery-worker celery-worker-export celery-beat
```

私网绑定 `NOTIFICATION_PUBLICATION_URL` 并禁用本地 Beat 消费同 outbox；不发布宿主 8181，故障不回退宽 Redis。

## 2. 环境变量

源文件 `apps/api/app/config.py`，基于 [`.env.example`](https://github.com/YOAO-Labs/YOAO/blob/dev/.env.example) 复制 `.env.production`（权限 `0600`）。标 **必填** 项在 `ENVIRONMENT=production` 缺失或为默认值时触发启动断言。

### 2.1 数据库与 Redis

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` **必填** | dev 本机 | `postgresql+asyncpg://...`（托管库加 `?ssl=require`）；可用无 DDL 权限的普通应用角色 |
| `MIGRATION_DATABASE_URL` | 空 → `DATABASE_URL` | Alembic 与维护 worker 的 owner 连接；API entrypoint 执行 `alembic upgrade head` 后清除该变量再启应用 |
| `DATABASE_URL_DOCKER` / `MIGRATION_DATABASE_URL_DOCKER` | dev 容器内 | 仅供开发 Compose 的 Celery worker 与维护 worker |
| `POSTGRES_{USER,PASSWORD,DB}` | `user/pass/annotation` | 仅内置 postgres 容器初始化用 |
| `REDIS_URL` **必填** | `redis://localhost:6379/0` | broker / 限流 / 通知（生产建议挂 AOF volume）；可选 `CELERY_BROKER_URL`、`NOTIFICATION_{SUBSCRIBE,PUBLISH}_REDIS_URL(_FILE)` |

### 2.2 对象存储 (RustFS / MinIO / S3 兼容)

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `S3_ENDPOINT` / `S3_ENDPOINT_DOCKER` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` **必填** | `localhost:9000` / `rustfs:9000` / `minioadmin` | 不含协议前缀；默认 Compose 服务为 `rustfs`（RustFS 1.1.0），生产必换密钥 |
| `S3_BUCKET` / `S3_DATASETS_BUCKET` / `S3_BUG_REPORTS_BUCKET` | `annotations` / `datasets` / `bug-reports` | 主标注 / 数据集 / 反馈附件桶 |
| `S3_AVATARS_BUCKET` / `S3_TRAINING_BUCKET` | `avatars` / `training` | 头像与训练冻结包；永久保留、纳入备份、不挂 lifecycle |
| `S3_INPUTS_BUCKET` | `accepted-inputs` | 已受理推理输入桶；**必须启用 versioning**，不挂 lifecycle，不可与 `media-cache` 共用 |
| `S3_DATA_DIR` / `S3_PUBLIC_URL` / `S3_USE_SSL` | `rustfsdata` / 空 / `false` | 卷或 bind 路径（勿挂旧 `miniodata`） / 外网签名 origin / 内部端点是否 TLS（公网 HTTPS 由 `S3_PUBLIC_URL` 决定） |
| `ML_BACKEND_STORAGE_HOST` | 空 | 模型可达对象存储 `host:port`（`ML_BACKEND_DEFAULT_URL` 与 `ML_BACKEND_OBSERVE_URLS` 已按 ADR-0221 移除） |
| `MASK_FORMAT_TEMP_QUOTA_BYTES` / `MAX_ENTRY_BYTES` / `MAX_ARCHIVE_FILES` / `MAX_COMPRESSION_RATIO` | `8 GiB` / `512 MiB` / `200000` / `100` | Mask 格式导入导出暂存与防压缩炸弹配额 |

import 桶已移除应用自动创建的 7 天规则（已登记预标输入由账本精确清理）；export 保留 7 天规则。

### 2.3 安全、前端、监控与可选项

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `ENVIRONMENT` **必填** | `development` | `development / staging / production` |
| `YOAO_DATA_DIR` | `./data` | 宿主机持久数据根。API 容器内固定为 `/var/lib/yoao`。`keys/`、`training/`、`analytics/` 等分别挂载，详见[目录与挂载表](./ml-backend-maintenance#artifact-paths)。 |
| `FORMAT_ADAPTER_ARTIFACTS_DIR` | `<PLUGIN_DEPLOY_OPERATIONS_DIR>/format-adapter-artifacts` | 不可变 stdio 格式适配器制品目录；生产 Compose 默认挂 `format_adapter_artifacts` 卷至 `/var/lib/yoao/format-adapter-artifacts`（API 读写、导入/导出 Worker 只读） |
| `YOAO_MASTER_KEY` / `YOAO_MASTER_KEY_FILE` | 留空 | 新装自动生成 `<YOAO_DATA_DIR>/keys/master.key`，仅 API 可读。外管时只填密钥或文件路径之一，单独保管原件。参见[配套备份与恢复](/ops/upgrade-guide#master-key-cutover)。 |
| `YOAO_EDITION` | `team` | 运行版本模式：`team`（默认）要求项目显式启用已就绪推理服务，新项目不自动继承；`personal` 下兼容且活跃的推理服务对新旧项目按需自动可用（不批量写入 `project_ml_backend_pool`，单项目显式停用仍生效） |
| `PLUGIN_SECURITY_PROFILE` / `TRUSTED_INTERNAL_NETWORKS` | `default` / 空 | 插件安全档位：`default` 放行回环与 RFC1918 私网、阻断公网 HTTP/元数据/重定向；`strict` 要求内网目标命中 `TRUSTED_INTERNAL_NETWORKS` 且强制 Bearer 令牌 |
| `SECRET_KEY` **必填** | — | 强随机密钥（API 媒体签名；未设 `IDENTITY_EMBEDDED_SIGNING_SECRET(_FILE)` 时兼作内嵌 JWT 派生源） |
| `CORS_ALLOW_ORIGINS` **production 必填** | dev localhost | 非空 JSON 数组或逗号分隔（同源也须显式填写）；`CORS_ALLOW_ORIGIN_REGEX` 生产自动忽略 |
| `ALLOW_OPEN_REGISTRATION` / `REQUIRE_EMAIL_VERIFICATION` | `false` / 生产默认开 | 开放注册与邮箱验证（开启验证前须先部署验证 `identity-mail-v2`） |
| `TURNSTILE_ENABLED` / `TURNSTILE_{SITE,SECRET}_KEY` / `VITE_TURNSTILE_SITE_KEY` | `false` / 空 | Cloudflare Turnstile（secret 绝不给前端） |
| `AUDIT_RETENTION_MONTHS` / `ACCESS_TOKEN_EXPIRE_MINUTES` | `12` / `1440` | 每月 2 日归档超期审计分区 / JWT TTL（高敏环境可设 `480`） |
| `CONNECTOR_ENCRYPTION_KEY` / `CONNECTOR_HOST_ALLOWLIST` / `CONNECTOR_DEPLOYMENT_SFTP_HOST` | 空 | Fernet 加密密钥 / 主机白名单默认值 / 部署主机 SFTP 快捷地址（容器内通过 `SSH_KNOWN_HOSTS_FILE` 只读挂载 `known_hosts`，默认 `/dev/null` 拒绝未知主机；独立 Source 另用 `ASSETS_SOURCE_SFTP_KNOWN_HOSTS_FILE`） |
| `FRONTEND_BASE_URL` / `VITE_SENTRY_DSN` / `VITE_EXPERIMENTAL_RASTER_MASK_WEBGPU` | `http://localhost:5173` / 空 / `true` | 前端硬编码同源 `/api/v1`（不读 `VITE_API_URL`）；WebGPU 开关改动须重建 Web 镜像 |
| `SENTRY_DSN` / `SENTRY_ENVIRONMENT` / `SENTRY_TRACES_SAMPLE_RATE` | 空 / `development` / `0.1` | 生产空 DSN 仅打 WARN |
| 未列 `.env.example` 可选项 | `config.py` | `MAX_INVITATIONS_PER_DAY=30`、`INVITATION_TTL_DAYS=7`、`ML_PREDICT_TIMEOUT=100`、`ML_HEALTH_TIMEOUT=10`、`AUDIT_ASYNC=true`、`TASK_EVENTS_ASYNC=true`、`OFFLINE_THRESHOLD_MINUTES=5`、`LOGIN_CAPTCHA_THRESHOLD=5`、`LOGIN_FAILED_WINDOW_SECONDS=3600` |

### 2.4 推理插件 GPU 运行参数与节点归属

主仓已移除旧内嵌 `docker-compose.ml*.yml`，团队版与个人版统一通过**插件市场**接入推理服务（由 `plugin-deployer-runner.py` 托管容器/独立 `uv` 进程，或「连接已有服务」校验 `manifest.json`，见 ADR-0221）。官方插件仓库 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference) 中的常用 GPU 运行参数参考：

- **Grounded-SAM-2**（默认 8001）：`SAM_VARIANT=tiny`、`DINO_VARIANT=T`、`BOX_THRESHOLD=0.35`、`TEXT_THRESHOLD=0.25`、`MODEL_POOL_CAP=1`（8G 卡 `1`、24G `1–2`、40/80G `2–4`）、`MODEL_POOL_BUILD_TIMEOUT=30`、`IDLE_UNLOAD_SECONDS=600`、`IDLE_CHECK_INTERVAL=60`、`VIDEO_MODEL_POOL_CAP=1`、`VIDEO_MODEL_POOL_BUILD_TIMEOUT=60`、`VIDEO_TRACKER_MAX_WINDOW_FRAMES=16`、`VIDEO_TRACKER_MAX_CONTEXT_FRAMES=64`、`VIDEO_IDLE_UNLOAD_SECONDS=600`。
- **SAM 3**（默认 8002，CUDA 12.8）：`SAM3_EMBEDDING_CACHE_SIZE=32`、`SAM3_SCORE_THRESHOLD=0.5`、`SAM3_IDLE_UNLOAD_SECONDS=600`、`SAM3_IDLE_CHECK_INTERVAL=60`、`SAM3_GPU_DEVICE_ID=1`（单卡改 `0`，严禁多值或 `all`）。
- **性能页节点归属**：在 `GPU_ARBITER_RESOURCES_JSON` 登记设备与宿主机；对 CPU 服务或未登记的设备，用 `ML_STATS_BACKEND_NODES_JSON` 显式声明「后端注册 UUID → 节点名」。修改映射后重建消费 `default` 队列的 `celery-worker` 容器。映射只能证明机器归属，不能替代插件对设备 UUID 的观测。见[性能监控的数据来源](../../dev/concepts/perfhud)。

### 2.5 应用邮件与监控告警 {#production-mail}

**默认栈无邮件执行者。** 恢复、验证、邀请与测试邮件统一由 `identity-mail-v2` 投递（API / Celery 禁配 `SMTP_PASSWORD(_FILE)`）。在仓库外私有 `$IDENTITY_OWNER_ENV` 配置 `IDENTITY_RUNTIME_MAIL_V2_DATABASE_URL_FILE`、`IDENTITY_RUNTIME_MAIL_SETTINGS_DATABASE_URL_FILE`、`IDENTITY_RUNTIME_RECOVERY_MAIL_KEY_FILE`（与 API 内嵌 `IDENTITY_RECOVERY_MAIL_KEY(_FILE)` 共享同一 Fernet key）及 `IDENTITY_MAIL_SMTP_{HOST,PORT,FROM,USER,PASSWORD_FILE}`：

```bash
docker compose --env-file .env.production --env-file "$IDENTITY_OWNER_ENV" \
  -f docker-compose.yml -f docker-compose.prod.yml -f infra/compose/docker-compose.identity.yml \
  up -d --build --wait identity-mail-v2
```

邮件投递进程与 API 共用镜像，并使用自己的数据库账号和 SMTP 凭据。标准 Compose 使用默认网络，LAN 部署使用 `IDENTITY_MAIL_NETWORK=shared`。启动后检查 `identity-mail-v2` 的健康状态，再在管理界面发送测试邮件。

**Alertmanager 邮件**（`--profile monitoring`，生产默认不发通知）：仓库外建配置并设 `ALERTMANAGER_CONFIG_FILE` 与 `ALERTMANAGER_SMTP_PASSWORD_FILE`（容器用户 `nobody` 可读、勿设全局可读）：

```yaml
global:
  smtp_smarthost: "smtp.example.com:587"
  smtp_from: "alerts@example.com"
  smtp_auth_username: "alerts@example.com"
  smtp_auth_password_file: /run/secrets/alertmanager_smtp_password
  smtp_require_tls: true
route:
  receiver: ops-email
  group_by: ["alertname", "service"]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
receivers:
  - name: ops-email
    email_configs:
      - to: "ops@example.com"
        send_resolved: true
```

```bash
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml \
  --profile monitoring run --rm --no-deps --entrypoint /bin/amtool \
  alertmanager check-config /etc/alertmanager/alertmanager.yml
```

## 3. 反向代理（Nginx）

容器化生产中，web 容器内 Nginx 已托管静态资源并反代 `/api/`、`/ws/` → `api:8000`，外层反代只需将 443 转发至 `127.0.0.1:8088`（保留 WS 升级头、`X-Forwarded-For` 与 `proxy_read_timeout >= 300s`，内网按需单独反代 `127.0.0.1:8080/metrics`）。进程式部署完整参考：

```nginx
upstream anno_api { server 127.0.0.1:8000; }
server {
    listen 443 ssl http2;
    server_name app.example.com;
    ssl_certificate     /etc/letsencrypt/live/app.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/app.example.com/privkey.pem;

    location /ws/ {
        proxy_pass http://anno_api;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 300s;
    }
    location /api/ {
        proxy_pass http://anno_api;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Real-IP $remote_addr;
        client_max_body_size 256m;
    }
    location /metrics { allow 10.0.0.0/8; deny all; proxy_pass http://anno_api; }
    location / { root /var/www/anno; try_files $uri /index.html; }
}
```

## 4. 启动顺序

### 4.1 首次安装与启动 {#compose-cold-start}

要求 Docker Compose v2.32+。先起基础服务并迁移，再装普通与受限角色授权：

```bash
stack() {
  docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml "$@"
}
stack config --quiet
stack up -d --wait postgres redis rustfs
stack build api
stack run --rm --no-deps --entrypoint alembic api upgrade head
```

#### 受限 Jobs 账号初始化 {#jobs-recovery-provisioning}

`celery-worker-jobs-recovery` 默认必需。创建独立无成员、无高权角色（用 `\password` 交互设密）：

```sql
CREATE ROLE yoao_jobs_dispatch_relay_client LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE yoao_jobs_publication_client LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
```

普通库先装应用授权（可参考[局域网部署](./lan-production#lan-cold-start)的 `pg-lan-production-grants.sql`），再装 Jobs 授权（模块 NOLOGIN owner 库改用 `pg-jobs-grants.sql -v grant_dispatch=1` + `pg-platform-grants.sql -v grant_module_execution=1`）：

```bash
psql -X -U "$AAP_MIGRATION_ROLE" -d "$AAP_DB" \
  -v grant_recovery=1 \
  -v expected_database="$AAP_DB" -v migration_role="$AAP_MIGRATION_ROLE" \
  -v application_role="$AAP_APP_ROLE" -v dispatch_role=yoao_jobs_dispatch_relay_client \
  -v publication_role=yoao_jobs_publication_client < infra/docker/pg-jobs-grants.sql
```

将两份单行 `postgresql://`（勿写 `+asyncpg`）DSN 写入仓库外私有文件，配 `JOBS_DISPATCH_DATABASE_URL_FILE`（仅给恢复 worker）与 `JOBS_PUBLICATION_DATABASE_URL_FILE`（给恢复 worker 与必要 producer/消费者；Beat 不挂载）。

#### 媒体执行角色 {#media-executor-provisioning}

为默认 Celery 视频 / 图片执行创建独立无成员 LOGIN `yoao_asset_media_worker_client`、`yoao_asset_image_worker_client` 并授权：

```bash
psql -X -U "$AAP_MIGRATION_ROLE" -d "$AAP_DB" \
  -v grant_media=1 -v expected_database="$AAP_DB" -v migration_role="$AAP_MIGRATION_ROLE" \
  -v assets_owner="$AAP_MIGRATION_ROLE" -v asset_media_worker_role=yoao_asset_media_worker_client \
  < infra/docker/pg-assets-grants.sql

psql -X -U "$AAP_MIGRATION_ROLE" -d "$AAP_DB" \
  -v grant_image=1 -v expected_database="$AAP_DB" -v migration_role="$AAP_MIGRATION_ROLE" \
  -v assets_owner="$AAP_MIGRATION_ROLE" -v asset_image_worker_role=yoao_asset_image_worker_client \
  < infra/docker/pg-assets-grants.sql
```

将单行 DSN 文件配为 `ASSETS_CELERY_VIDEO_DATABASE_URL_FILE`（挂通用 / GPU / CPU worker）与 `ASSETS_CELERY_IMAGE_DATABASE_URL_FILE`（另挂图片 worker；API / Beat / Jobs 恢复 / 维护 / 导出 / GPU 控制不挂载）。显式切 `split` 时改用 `ASSETS_MEDIA_WORKER_DATABASE_URL_FILE` / `ASSETS_IMAGES_DATABASE_URL_FILE`。

启动完整默认栈（宿主 `8080`/`8088` 默认绑 `${PROXY_BIND_HOST:-127.0.0.1}`，勿绑 `0.0.0.0`）：

```bash
stack up -d --build --wait
stack ps celery-worker-jobs-recovery celery-beat api web
```

> 隔离冒烟可用 `python3 scripts/tests/test_compose_mail.py` 与 `stack config --services` 检查（默认无 `mailpit`/`alertmanager`）；Alertmanager 投递冒烟可在隔离 `internal: true` 网络内用 `amtool --alertmanager.url=http://localhost:9093 alert add alertname=SMTPDeliverySmoke service=smtp-smoke` 指向本地只收不转 `smtp-fixture`。

### 4.2 Celery 队列与 Beat

| 服务 | 队列 | 并发 / 说明 |
| --- | --- | --- |
| `celery-worker` | `default,media,cleanup,audit` | 通用 / 转码 / 清理 / 审计与事件入库 |
| `celery-worker-maintenance` | `maintenance` | 单并发；分区创建、审计归档、统计刷新（持 owner 连接） |
| `celery-worker-gpu-control` | `gpu.control` | 单并发；显存修复与生命周期回收 |
| `celery-worker-gpu` | `ml,gpu` | 默认 `CELERY_GPU_CONCURRENCY=2`（`PREANNOTATE_GPU_QUEUE=ml`） |
| `celery-worker-cpu` | `ml.cpu` | 默认 `CELERY_CPU_CONCURRENCY=4`（`PREANNOTATE_CPU_QUEUE=ml.cpu`） |
| `celery-worker-export` | `export` | 导出资源隔离 |
| `celery-worker-image-pyramid` | `image-pyramid` | 图片尺寸、缩略图与金字塔 |
| `celery-worker-jobs-recovery` | `jobs.recovery` | 窄凭据续投丢失首发任务 |
| `celery-beat` | — | **必须单实例**；调度 Jobs 恢复、默认通知 outbox、归档与 `recover_prediction_inputs`（每分钟至 `cleanup`） |

### 4.3 首个 super_admin（bootstrap_admin）

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec \
  -e ADMIN_EMAIL=ops@your-org.com \
  -e ADMIN_PASSWORD='set-a-strong-one' \
  -e ADMIN_NAME='平台管理员' \
  api python -m scripts.bootstrap_admin
```

同邮箱存在时跳过，写 `system.bootstrap_admin` 审计；跑完立即清 shell 历史并要求首登改密。

### 4.4 进程式部署（替代路径）

完成迁移与[受限 Jobs 授权](#jobs-recovery-provisioning)后，`JOBS_RECOVERY_ENV` 仅给恢复进程加载：

```bash
# API
cd apps/api && uv sync && uv run alembic upgrade head
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers $(($(nproc) * 2 + 1))

# Workers & 单实例 Beat
MIGRATION_DATABASE_URL= uv run celery -A app.workers.celery_app worker -l info -Q default,media,cleanup,audit --concurrency=4
DATABASE_URL="${MIGRATION_DATABASE_URL:-$DATABASE_URL}" MIGRATION_DATABASE_URL= uv run celery -A app.workers.celery_app worker -l info -Q maintenance --concurrency=1 --prefetch-multiplier=1
uv run celery -A app.workers.celery_app worker -l info -Q gpu.control --concurrency=1 --prefetch-multiplier=1
uv run celery -A app.workers.celery_app worker -l info -Q ml,gpu --concurrency=2
uv run celery -A app.workers.celery_app worker -l info -Q ml.cpu --concurrency=4
uv run celery -A app.workers.celery_app worker -l info -Q export --concurrency=2
uv run celery -A app.workers.celery_app worker -l info -Q image-pyramid --concurrency=1 --prefetch-multiplier=1
uv run --env-file "$JOBS_RECOVERY_ENV" python -m app.workers.jobs_dispatch
uv run --env-file "$JOBS_RECOVERY_ENV" celery -A app.workers.celery_app worker -l info -Q jobs.recovery --concurrency=1 --prefetch-multiplier=1
# 此处工作目录是 apps/api。若已指定数据根，请使用宿主机绝对路径。
beat_dir="${YOAO_DATA_DIR:-$PWD/../../data}/host/celery"
mkdir -p -m 0700 "$beat_dir"
uv run celery -A app.workers.celery_app beat -l info --schedule="$beat_dir/beat-schedule"

# Web 静态产物 → 宿主机 Nginx
pnpm install --filter web && pnpm --filter web build
```

## 5. 备份与恢复

### 5.0 恢复前提与执行权

数据库（含所有 owner 私有 schema、回执与窗口字节，不可仅导 `public`）、九用途对象及独立密钥须属同一备份代次，须覆盖 API / Worker / Beat / 清理与外部写入的全局停写门禁。本地演练见[一致备份与隔离恢复演练](./storage-recovery)。

视频执行与推理路由权威绑定数据库身份。隔离恢复目标须先停源端所有写入凭据，再安装 `pg-inference-grants.sql -v grant_video_restore=1` 并通过[离线视频恢复 operator](/api/guides/inference-runtime#离线视频恢复-operator)轮换两类权威与全局 drain 后，才允许新 claim。详见 [ADR-0160](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0160-coordinated-video-restore.md)。

### 5.1 Postgres、S3（RustFS / MinIO）、Redis 与卷路径

```bash
# Postgres 全量备份 & 恢复（pg_restore 走 COPY，不受 audit_logs 不可变触发器阻断）
pg_dump -Fc -U user -d annotation -f /backup/anno-$(date +%F).pgdump
pg_restore -U user -d annotation_new -j 4 /backup/anno-2026-05-06.pgdump

# S3 按九用途完整登记去重备份（annotations/datasets/bug-reports/media-cache/audit-archive/import/export/avatars/training）
# RustFS 容器内随附 /usr/bin/rc（命令与 MinIO mc 兼容）
rc mirror anno/annotations s3-backup/anno/annotations
rc mirror anno/datasets    s3-backup/anno/datasets
rc mirror anno/avatars     s3-backup/anno/avatars
```

- **`S3_INPUTS_BUCKET`（`accepted-inputs`）**：必须使用能保留原始 `VersionId`、ETag 与元数据的备份方式（普通 `mc mirror` 重新 PUT 会生成新 VersionId，破坏冻结引用）。恢复顺序见[恢复顺序与物理映射](./storage-recovery#恢复顺序与物理映射)。
- **Redis**：无业务真值，重启 / 丢失需对账 Celery 作业、重置锁 / 路由账本并评估 JWT 黑名单失效风险。

### 5.2 将基础设施卷放到指定磁盘 {#host-volumes}

新建部署时，先将 `DATA_ROOT` 设为宿主机绝对路径，再创建四个子目录。`infra/compose/docker-compose.hostvols.yml` 只重定向 `pgdata`、`rustfsdata`、`prometheus_data` 和 `grafana_data`。确保各服务账号能写入自己的目录。

```bash
export DATA_ROOT=/srv/annotation-data
mkdir -p "$DATA_ROOT"/infra/{postgres,rustfs,prometheus,grafana}
docker compose --env-file .env.production \
  -f docker-compose.yml -f docker-compose.prod.yml \
  -f infra/compose/docker-compose.hostvols.yml up -d
```

`DATA_ROOT` 不会改变 `YOAO_DATA_DIR`、模型权重卷或插件部署队列。若 `S3_DATA_DIR` 已指定宿主目录，RustFS 直接使用该目录，不使用 `rustfsdata` 卷。后续管理同一项目时，沿用相同的 Compose 文件列表和 `DATA_ROOT`。

## 6. 升级与健康检查

按[升级指南](/ops/upgrade-guide)备份 → 重建拉起 → 冒烟检查（不可对含迁移屏障的升级直接 `alembic downgrade -1` 或 `stamp`）：

```bash
docker compose --env-file .env.production -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait
curl -fsS http://127.0.0.1:8080/health && curl -fsS https://app.example.com/healthz
```

## 7. 健康检查端点

| 端点 | 检查项 | 用途 |
| --- | --- | --- |
| `/health` | 聚合健康（API 私有端口直连） | LB liveness / 冒烟 |
| `/health/db` · `/health/redis` · `/health/minio` · `/health/celery` | 单依赖就绪 | readinessProbe / 监控 |
| `/healthz` | Web 容器存活（经外层 HTTPS） | Web 探针 |
| `/metrics` | Prometheus exposition | 仅内网采集 |

## 8. 常见问题速查

- **`DEFAULT SECRET KEY` / `CORS_ALLOW_ORIGINS` 启动报错**：生产须生成强随机密钥（`python -c "import secrets; print(secrets.token_hex(32))"`）并显式配非空 `CORS_ALLOW_ORIGINS`。
- **WS 1006 掉线**：全链路反代 / LB 的 `proxy_read_timeout` 须 ≥ 60s（建议 300s，> 30s 心跳）。
- **`psycopg2 not installed` / `permission denied for schema public`**：确认 `MIGRATION_DATABASE_URL` 用 `postgresql+asyncpg://` 且指向 schema owner，不给运行角色授 `public` CREATE。
- **ML Backend 504**：按需调高 `ML_HEALTH_TIMEOUT`（默认 10s）。

## 8.5 GPU 节点部署

### 声明平台可分配的物理 GPU

每张 GPU / MIG 须用 `<resource_domain>/<physical_device_token>` 显式声明（优先 UUID；Compose 同源注入 `GPU_PHYSICAL_DEVICE_TOKEN`，旧 `AAP_GPU_PHYSICAL_DEVICE_TOKEN` 已停用）：

```dotenv
GPU_ARBITER_MODE=off
GPU_ARBITER_ROLLOUT_ENABLED=false
GPU_ARBITER_COLLECTOR_DATABASE_URL_FILE=/secure/aap-gpu-collector-database-url
GPU_ARBITER_RESOURCES_JSON={"gpu-node-a/GPU-xxx":{"node_id":"gpu-node-a","physical_device_token":"GPU-xxx","allocatable_mb":22000,"mode":"off"}}
GPU_ARBITER_ADMISSION_TIMEOUT_SECONDS=30
GPU_ARBITER_RESIDENCY_COOLDOWN_SECONDS=30
GPU_LIFECYCLE_SIGNING_KEYS_FILE=/secure/aap-gpu-signing-keys.json
GPU_LIFECYCLE_ACTIVE_SIGNING_KID=production-current
```

- `GPU_ARBITER_ROLLOUT_ENABLED` 默认 `false`；回滚须先降 resource `mode` 为 `observe`/`off` 并保持 latch 开启，待管理 API 确认 rollout 收敛至 `off` 后再关 latch（切勿清表 / 清 Redis）。
- **独立 tombstone collector 角色**：创建无高权、无继承的 `collector_role`，由 schema owner 执行授权并把单行 `postgresql+asyncpg` URL 以 `0400` 挂给 `celery-worker-gpu-control`：

```bash
docker compose exec -T postgres psql -U <schema-owner> -d annotation \
  -v application_role=<application-role> \
  -v collector_role=<collector-role> \
  < apps/api/scripts/configure_gpu_collector_role.sql
```

- **签名密钥**：`GPU_LIFECYCLE_SIGNING_KEYS_FILE`（`0400` 宿主只读 bind，`kid -> unpadded-base64url(32B Ed25519 seed)`）仅挂给 API、通用 / GPU / `gpu.control` worker；ML backend 仅收 `GPU_LIFECYCLE_VERIFY_KEYS_JSON` 公钥环。轮换先扩公钥环 → 切 `ACTIVE_SIGNING_KID` → 待旧 lease 收敛再删旧 key。

### 启用官方推理 GPU 服务

团队版与个人版均通过**插件市场**接入官方与第三方推理插件（见 ADR-0221；不再使用旧 `ML_BACKEND_OBSERVE_URLS` 或 `ML_BACKEND_DEFAULT_URL` 环境变量同步）。推荐方式：

1. **托管安装（推荐）**：按[插件部署器与远端节点](./ml-backend-maintenance#plugin-deployer)在宿主机或远端 GPU 节点运行 `plugin-deployer-runner.py`（本机叠加 `infra/compose/docker-compose.plugin-deployer.yml` 配合宿主机 `yoao-plugin-deployer.service`，不向容器暴露 Docker socket），然后在插件市场选择 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference) 官方插件按受管容器或独立 `uv` 进程安装。
2. **连接已有服务**：若使用 [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/inference) 中的独立 Compose / 容器手工部署官方推理服务（如 Grounded-SAM-2、SAM 3、Ultralytics YOLO、ONNXTools、RapidOCR），须配置固定镜像摘要、`YOAO_PLUGIN_TOKEN_FILE`（非回环部署必填）与实例级 `*_GPU_LIFECYCLE_{REGISTRY,RESOURCE}_ID`，再在插件市场「连接已有服务」校验 `manifest.json` 并登记。

仅在目标镜像 + 权重 + 物理卡完成生命周期隔离与显存回收验收后，才将对应 `*_MANAGED_LIFECYCLE_VERIFIED` 置为字面量 `1`（默认 `0`）。验收不变量见[GPU 显存仲裁验收 Runbook](/ops/runbooks/gpu-arbitration-acceptance)。

### 对象存储访问与签名契约

SigV4 将 Host 纳入签名，禁止改写已签链接主机名：

| 配置方式 | 签名与代理要求 |
| --- | --- |
| `S3_PUBLIC_URL` 为空 | 浏览器直连内部端点 |
| 相对 `/minio` | 签内部端点；代理去 `/minio` 并恢复 Host 为精确内部端点（`localhost:9000` 与 `127.0.0.1:9000` 不可混用；Vite 配 `S3_PROXY_TARGET`） |
| 绝对 `https://objects.example.com` | 签公共 origin；代理保留原 Host |
| 绝对 `https://app.example.com/files` | 签公共 origin；代理去前缀但保留公共 Host |
| `ML_BACKEND_STORAGE_HOST` | 模型可达的 `host:port`（如 dev 容器桥 `172.17.0.1:9000`），与浏览器地址无关 |

### 8.5 受控训练监督器与训练器插件 {#_8-5-受控训练执行器-training-executor}

`apps/training-executor` 无 ML 依赖，部署在目标 GPU/CPU 宿主机上（通过平台自动配置槽位与 systemd 模板 `infra/systemd/yoao-training-executor@.service.in` 启动，旧 `docker-compose.training.yml` 已退役），领取作业后按 `yoao-trainer/v1` 拉起一次性断网非 root 训练器容器或受限本地训练器进程。

升级使用登记存储的远端训练节点时，先暂停新任务并等待在途训练和预览收尾。在同一维护窗口更新存储网关、API 和训练监督器。恢复接单前，确认试训能通过 `validate-config --spec` 校验，预览图和报告能按原对象版本回读。不要用上传进度或对象存在代替完成回执。

```bash
# 1. 查看物理 GPU UUID（节点与槽位受限凭据由平台 /api/v1/admin/training/nodes/provision 签发，租约签名密钥由 API 从 YOAO_MASTER_KEY 派生）
nvidia-smi -L

# 2. 准备并分发受控基础权重（TRAINING_MODELS_PATH 同机用同一绝对路径）
apps/api/.venv/bin/python scripts/ci/prepare-controlled-model-assets.py \
  --asset-manifest /secure/reviewed-model-assets.json \
  --source-dir /secure/reviewed-weights --target-dir /srv/aap/model-assets --publish
apps/api/.venv/bin/python scripts/ci/prepare-controlled-model-assets.py \
  --asset-manifest /secure/reviewed-model-assets.json \
  --from-bucket --target-dir /srv/aap/model-assets

# 3. 同步宿主机训练执行器依赖并按槽位启动（或经插件市场/远端节点自动配置生成 systemd 槽位单元）
(cd apps/training-executor && uv sync --locked)
# 使用 infra/systemd/yoao-training-executor@.service.in 安装后启动对应槽位：
systemctl --user enable --now "yoao-training-executor@<slot-name>.service"

# 4. 在插件市场训练器详情页（或 POST /api/v1/admin/trainer-plugins/trials）选择不可变镜像 @sha256:... 或节点已发现的本地训练器包，
#    由在线执行器自动完成 describe / validate-config / 固定样本 train 试训核验（default 档位可自动启用，strict 档位试训通过后执行 enable）
yoao plugins trainer list --json
yoao plugins trainer enable yoao.trainer.ultralytics-yolo --expected-revision 2 --yes
```

平台 `.env` 配 `TRAINING_ENABLED=true`、`TRAINING_NODE_ID`、`TRAINING_GPU_UUID`（多卡用 `TRAINING_GPU_UUIDS` / `TRAINING_CPU_SLOTS`）；监督器槽位 `.env` 另配节点登记签发的槽位凭据、`TRAINING_STATE_DIR`、`TRAINING_MODELS_PATH`（容器模式另配不可变 `TRAINING_IMAGE`、`TRAINING_IMAGE_DIGEST`；训练租约签名与执行器凭据校验均由 API 基于 `YOAO_MASTER_KEY` 派生，无需手工配置静态执行器密钥；本地进程模式可省略容器镜像并可选配 `TRAINING_LOCAL_PLUGIN_ROOTS` 指定本地训练器包扫描目录，获准摘要经 `/claim` 动态同步，无需重启执行器）。槽位文件位置见[训练节点与槽位](./ml-backend-maintenance#ssh-训练节点)。

#### 5. 实际训练成员回执的部署验收 {#5-实际训练成员回执的部署验收}

1. 确认目标节点无排队 / 运行 / 上传中实验；同物理 GPU 沿用同一 `TRAINING_NODE_ID` 与持久 `/state`。
2. 同步发布监督器摘要与训练器 `@sha256:...` 并启用，重建监督器。
3. 查 `/api/v1/training/catalog` 与 `runtime_identity()`，核对 `executor_protocol=3`、`trainer_protocols=["yoao-trainer/v1"]`、`image_digest`、`gpu_uuid`、`input_receipt_policy_digest` 与 `base_asset_sha256`。
4. 用 train/val 非空且含完整 `samples` 清单的数据版本提交小实验，核验受管容器 `--network=none`、`cap_drop=ALL`、`no-new-privileges` 与只读 `/models`、`/work/input`。
5. 下载 `manifest.json` 与 `result.json`，独立核对 `input_membership` 与冻结清单一致、训练容器已删且 GPU 租约已释放。详见[实际训练成员回执](/api/guides/training-datasets#实际训练成员回执)。

## 受控存储根目录

以只读 bind 挂载受控数据根并通过[存储位置 API](/api/guides/storage-locations)动态登记子目录（要求 Linux 5.6+ `openat2`，拒绝 `/`、符号链接与跨子挂载；新增子目录或动态登记无需重建容器，改挂载 / env 需重建容器）：

```yaml
services:
  api:
    environment:
      STORAGE_FILESYSTEM_ROOTS: '{"ceph":"/mnt/cephfs"}'
    volumes:
      - type: bind
        source: /cephfsdata
        target: /mnt/cephfs
        read_only: true
        bind: { create_host_path: false }
  celery-worker:
    environment:
      STORAGE_FILESYSTEM_ROOTS: '{"ceph":"/mnt/cephfs"}'
    volumes:
      - type: bind
        source: /cephfsdata
        target: /mnt/cephfs
        read_only: true
        bind: { create_host_path: false }
```

- 挂载后须分别对 API 与指定 Celery hostname 做带 `sample_file` 的 `list/read/range` 探测（证据 5 分钟过期）。
- **严格读取临时预算**：每 API 进程最多 4 份 × 64 MiB = 256 MiB 临时快照（多进程累加），勿将 tmpdir 置于只读业务源。
- **完整原图缓存维护**：保持 Beat 与 `cleanup` worker 运行，确认注册 `app.workers.original_cache.maintain_original_cache`（每分钟 ≤50 条），`original_cache_entries` 随库备份。
- **周期来源扫描**（迁移 `0202`）：确认 `default` worker 注册 `tick_source_syncs`、指定 worker 注册 `advance_source_sync` 并消费 `worker_direct`，唯一 Beat 每 60s 巡检。

## 只读 SFTP 引用

专用只读 jail（`/srv/aap-jail` 及上级须 root 拥有且不可他写，数据只读挂至 `/srv/aap-jail/data`）：

```text
Match User aap-reader
    ChrootDirectory /srv/aap-jail
    ForceCommand internal-sftp -R -d /
    DisableForwarding yes
    PermitTTY no
    PermitUserRC no
    PasswordAuthentication no
```

实测越界读取与写删均拒绝后，在读取已登记来源的 Source 进程配置 `STORAGE_SFTP_ROOTS`（同时将主机加入连接器白名单；连接器 `base_path` 填 `/`，严格客户端仅信此处公钥、不读 `known_hosts`）：

```dotenv
STORAGE_SFTP_ROOTS={"company-sftp":{"host":"sftp.example.internal","port":22,"username":"aap-reader","host_key":"ssh-ed25519 <实际公钥的base64内容>"}}
```

轮换 / 撤回先在平台禁用位置提交修订，再更新 Source 并重探节点。
