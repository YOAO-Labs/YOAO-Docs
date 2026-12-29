---
title: 端口暴露与网络安全
audience: [ops, dev]
type: explanation
status: stable
last_reviewed: 2026-12-29
---

# 端口暴露与网络安全

> 本页聚焦**网络与部署层**边界；应用层安全机制（JWT、RBAC、限流、审计、CSP、CORS）见 [安全模型](/ops/security/)。

**核心原则**：对公网仅暴露最外层反向代理（HTTPS / 443）。API、数据库、对象存储与监控端口一律绑定回环或内网网卡。

## 1. 端口清单

基于 `docker-compose.yml` + `docker-compose.prod.yml`：

| 端口               | 服务                                | 生产是否发布到宿主  | 说明                                                                     |
| ------------------ | ----------------------------------- | :-----------------: | ------------------------------------------------------------------------ |
| 443                | 外层反代（Nginx / Caddy）           | ✅ **唯一公网入口** | 终结 TLS，转发至 web 容器                                                |
| 8088               | web 容器（`8088:80`）               | 仅回环 `127.0.0.1`  | 托管静态资源并反代 `/api/` `/ws/` → `api:8000`；由外层反代指向           |
| 8080               | api 容器（`8080:8000`）             | 仅回环 `127.0.0.1`  | FastAPI/uvicorn，严禁直开公网                                            |
| 5432               | postgres                            |    ❌ **不发布**    | prod 中 `ports: !reset []`；容器间走内网 `postgres:5432`                 |
| 6379               | redis                               |    ❌ **不发布**    | 同上 `redis:6379`                                                        |
| 9000 / 9001        | RustFS (S3) API / 控制台            |    ❌ **不发布**    | 同上 `rustfs:9000`；对外访问靠 `S3_PUBLIC_URL`（见 §3.3）             |
| 8025 / 1025        | mailpit（仅 dev）                   |    ❌ **无服务**    | 生产移除该服务；发信须配真实中继                                         |
| 8001–8005 / 18100–18120 | 推理插件服务（外部或部署器托管） | ⚠️ 仅可信内网 | 推理插件经插件市场托管或直连（默认部署器端口段 `18100-18120`）；须限制仅内网/部署器网络可达，或用 `DOCKER-USER` 拦截外网 |
| 9090 / 3001 / 9093 | Prometheus / Grafana / Alertmanager |    ⚠️ 仅内网/VPN    | 监控 profile，默认不启动                                                 |

> Compose 的 `ports` 合并行为是 **append**，不能直接覆盖基础文件的 `0.0.0.0` 映射；`docker-compose.prod.yml` 使用 `ports: !reset []`（Compose v2.24+）彻底移除 PG/Redis/RustFS 的宿主发布。

## 2. 网络层威胁与端口绑定（防 Docker 绕过 ufw）

| 威胁                             | 后果                                                 | 缓解                                                     |
| -------------------------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| **API Key 明文传输**             | SDK 直连 `http://IP:8000` 导致 Bearer Key 被截获     | 仅走反代 HTTPS                                           |
| **绕过反代防护层**               | uvicorn 无 WAF / 连接数限制                          | 后端仅绑回环/内网，公网入口只有反代                      |
| **Docker 端口映射绕过 ufw**      | `ports: 0.0.0.0:8080` 写 `DOCKER` 链，优先级高于 ufw | 显式绑 `127.0.0.1:` / 内网 IP，或用 `DOCKER-USER` 链     |
| **`/docs` `/openapi.json` 泄露** | 暴露完整 API 结构                                    | 反代按 path 限制或生产关闭 docs                          |
| **`/metrics` 泄露内部路由**      | 暴露内部端点与流量特征                               | 反代配置 `allow 10.0.0.0/8; deny all`                    |
| **presigned URL 指向内网**       | 远程客户端 API 通但上传/下载失败                     | 配置对外可达的 `S3_PUBLIC_URL`（§3.3）                |

### 2.1 绑定回环或内网网卡（推荐）

`docker-compose.prod.yml` 默认将 api/web 绑定 `${PROXY_BIND_HOST:-127.0.0.1}`，并清空基础组件宿主端口：

```yaml
services:
  api:
    ports:
      - "${PROXY_BIND_HOST:-127.0.0.1}:8080:8000"
  web:
    ports:
      - "${PROXY_BIND_HOST:-127.0.0.1}:8088:80"
  postgres: { ports: !reset [] }
  redis: { ports: !reset [] }
  rustfs: { ports: !reset [] }
```

- **反代同机（默认）**：无需修改，外层反代 `proxy_pass http://127.0.0.1:8088;`。
- **反代异机**：在 `.env.production` 设置 `PROXY_BIND_HOST=<内网IP>`（如 `10.0.0.5`）；**切勿设为 `0.0.0.0`**。

<ExcalidrawDiagram
  src="/diagrams/shared/deployment/production-network-boundaries.svg"
  alt="生产环境的外层反代与容器同机时通过回环 8088 进入 web，异机时通过容器主机内网 IP 的 8088 进入 web，两者的公网都只暴露 443"
  caption="反向代理同机与异机时的网卡绑定边界"
/>

### 2.2 `DOCKER-USER` 链兜底与核验

端口不得不绑定 `0.0.0.0` 时，在 `DOCKER-USER` 链限制源网段：

```bash
iptables -I DOCKER-USER -i eth0 ! -s 10.0.0.0/8 -j DROP
```

核验宿主监听地址（确认无 `0.0.0.0:`）：

```bash
ss -tlnp | grep -E ':(8000|8080|8088)'
```

## 3. 远程 SDK / CLI 与站点 Agent 安全边界

### 3.1 走 HTTPS 域名

```bash
export YOAO_BASE_URL=https://app.example.com
export YOAO_API_KEY=ak_...
```

严禁远程使用 `http://<IP>:8000`。外层反代 443 → web 容器 8088 → `api:8000`（示例见[生产部署](/ops/deploy/docker-compose)）。

### 3.2 API Key 管理

- 通过 Web「我的 API Keys」或 `yoao login`（`me/api-keys`）签发，默认落盘 `~/.config/yoao/config.toml`（权限 `0600`），禁止提交到 Git 或共享。
- 疑似泄露时立即通过 `me/api-keys/{id}/rotate` 轮换或删除。

### 3.3 presigned URL 对外可达性

上传（`upload-init` → 预签名 PUT）与下载（绝对 URL）由客户端直接访问对象存储，不携带平台认证头。若签名指向内网地址（如 `http://rustfs:9000`），远程上传下载会超时或失败：

- 将 `S3_PUBLIC_URL` 设为远程可达的 HTTPS 地址（详见[生产部署](/ops/deploy/docker-compose)）。
- `S3_USE_SSL` 仅控制 API/worker 到内部 `S3_ENDPOINT` 的连接协议，不替代 `S3_PUBLIC_URL` 的 HTTPS 配置。

### 3.4 只读站点 Agent 出站边界

[只读站点 Agent](/ops/deploy/site-agents)（`yoao-storage-agent`）适用于中心无法入站的内网数据服务器：

- **零入站端口**：不监听本地/公网端口，仅向中心反代 `443` 发起出站长轮询（`POST /api/v1/site-agents/commands/poll`）、分块上传与回执。
- **严格 TLS 与无重定向**：强制校验证书（私有 CA 通过 `0600` 配置的 `ca_file` 指定），拒绝 HTTP、拒绝 3xx 重定向且不读环境变量代理。
- **独立凭证域**：使用一次性配对换取的专用 Bearer token 与 `X-Agent-Session` 访问 `/api/v1/site-agents/commands/*`，与用户 JWT / SDK API Key 隔离。

## 4. 上线前纵深防御检查清单

- [ ] `8080` / `8088` 绑定 `127.0.0.1` 或内网 IP，非 `0.0.0.0`（`ss -tlnp` 复核）
- [ ] PG `5432` / Redis `6379` / RustFS（或 MinIO）`9000` 未发布到宿主（`docker compose ... config` 无 `ports`）
- [ ] 推理插件与部署器端口（如 `8001–8005` / `18100–18120`）仅对 API 与 Worker 可信网络放行
- [ ] 防火墙未被 Docker 绕过（绑定收紧或配置 `DOCKER-USER`）
- [ ] 公网仅放行 `443`，反代终结 TLS 且启用有效证书与 HSTS
- [ ] `ENVIRONMENT=production`、强随机 `SECRET_KEY`、显式 `CORS_ALLOW_ORIGINS`（见[安全模型](/ops/security/)）
- [ ] `/metrics` 仅内网 `allow`
- [ ] `S3_PUBLIC_URL` 对外 HTTPS 可达、`S3_USE_SSL` 与内部 `S3_ENDPOINT` 一致、默认凭据已替换
- [ ] Redis 启用 `requirepass` 且 `REDIS_URL` 同步含密
- [ ] 生产无 Mailpit；需要发信时已配真实中继
- [ ] 远程 SDK 使用 `https://` 与 `0600` 配置文件；监控端口（`9090`/`3001`/`9093`）仅内网/VPN 可达

## 相关

- [生产部署](/ops/deploy/docker-compose)
- [安全模型](/ops/security/)
- [运行环境形态](/dev/concepts/runtime-environments)
- [部署拓扑](/dev/concepts/deployment-topology)
