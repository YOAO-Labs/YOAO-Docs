---
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-10-19
---

# 连接器安全与部署配置

存储连接器的密钥加密、SSRF 白名单与导入护栏配置参考。架构见[存储连接器](/dev/concepts/storage-connections)，完整 env 清单见[环境变量](/dev/reference/env-vars)。

## 配置项

| 环境变量                                           | 默认值                    | 作用                                                              |
| -------------------------------------------------- | ------------------------- | ----------------------------------------------------------------- |
| `CONNECTOR_ENCRYPTION_KEY`                         | （空）                    | 连接器密钥 Fernet key；**留空时加解密 API 返回 503**              |
| `CONNECTOR_HOST_ALLOWLIST`                         | （空）                    | SSRF 主机白名单部署默认值；DB 值优先覆盖                          |
| `ASSETS_SOURCE_CONNECTOR_ENCRYPTION_KEY` / `_FILE` | （空）                    | 独立 Source 同款 Fernet key（直传或 secret 文件二选一）           |
| `ASSETS_SOURCE_CONNECTOR_HOST_ALLOWLIST`           | `[]`                      | 独立 Source JSON 数组白名单默认值，同样受 DB 覆盖                 |
| `ASSETS_SOURCE_SFTP_KNOWN_HOSTS_FILE`              | （空）                    | 独立 Source SFTP 可信主机指纹文件                                 |
| `CONNECTOR_DEPLOYMENT_SFTP_HOST`                   | （空）                    | 部署主机 SFTP 快捷项预填地址（不含凭据或放行规则）                |
| `DATASET_IMPORT_MAX_FILES`                         | `50000`                   | 单次连接器导入文件数上限                                          |
| `DATASET_IMPORT_MAX_TOTAL_BYTES`                   | `214748364800`（200 GiB） | 单次连接器导入总字节上限                                          |

## 密钥加密（`CONNECTOR_ENCRYPTION_KEY`）

连接器密钥以 Fernet 对称加密存入 `storage_connections.secret_enc`，与 JWT `secret_key` 隔离。生成命令：

```bash
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

- 本地工作流、独立 Source 与导入执行器共用同一 Fernet key（Source 缺 key 可启动但创建/轮换/解密返 503；导入执行器缺 key 拒绝启动，支持 `CONNECTOR_ENCRYPTION_KEY_FILE`）。
- **切勿直接轮换已有 key**：旧 `secret_enc` 将报 `ConnectorCryptoError`，须重新录入各连接器密钥。

## SSRF 白名单（`CONNECTOR_HOST_ALLOWLIST`）

创建、替换 config、测试与导入前，目标主机须命中 `connectors.host_guard` 白名单（改名、空补丁、仅轮换凭据不做网络校验）：

- **来源与优先级**：持久化于 `system_settings.connector_host_allowlist`；超管通过 `PUT /storage-connections/allowlist` 写入即运行时覆盖 env（显式空数组亦为覆盖，语义全拒），`DELETE` 恢复 env 默认值。本地 env 支持逗号分隔或 JSON 数组，独立 Source 仅支持 JSON 数组。最多 256 条，禁止 URL/端口/路径/`*` 通配符（返 422）。
- **允许形态**：CIDR（`10.0.3.0/24`）、单 IP（`192.168.1.50`）、精确域名（`oss-cn-hangzhou.aliyuncs.com`）、后缀域名（`.aliyuncs.com`）。**空白名单 = 全拒**。
- **始终拒绝（`HARD_BLOCK`）**：目标解析出 loopback（`127.0.0.1`/`::1`）、link-local（`169.254.0.0/16` 含云元数据 `169.254.169.254`）、multicast、`0.0.0.0`/`::`、reserved 一律拒绝。
- **本地 Docker 提示**：容器访问宿主机 SFTP/MinIO 可放行 Docker 网桥地址，例如 `CONNECTOR_HOST_ALLOWLIST=172.17.0.1/32`。

## 部署主机 SFTP 与主机指纹

配置 `CONNECTOR_DEPLOYMENT_SFTP_HOST` 后，超管可在连接器页点「添加部署主机」预填地址与端口 22（仍须手动配白名单与专用只读 SFTP 私钥账号）。Source 使用 Paramiko `RejectPolicy` 核验 RSA/Ed25519/ECDSA 主机指纹（读 `ASSETS_SOURCE_SFTP_KNOWN_HOSTS_FILE` 或系统 `known_hosts`，未知主机拒绝）；Importer 不持 SSH 私钥。

## 导入护栏

- API 受理时冻结 `DATASET_IMPORT_MAX_FILES` 与 `DATASET_IMPORT_MAX_TOTAL_BYTES`（超限失败，须缩小 `source_path` 或配 `include_globs`）；修改部署配置不影响已受理作业。
- 协议硬限：不可变清单 ≤ 16 MiB；单对象 ≤ 10,000 分块 × 64 MiB（625 GiB）。
- 导入执行器用独立租约函数账号，不读业务表、不连 Redis/Celery，内建目的端仅限写/中止 `dataset-sources/*`；未登记的复制对象保留不自动回收（见[独立连接器导入](/dev/concepts/module-deployment#独立连接器导入执行)）。

## 相关文档

- [概念 · 存储连接器](/dev/concepts/storage-connections) · [API · 存储连接器](/api/guides/storage-connections) · [环境变量](/dev/reference/env-vars) · [容器网络与 loopback](/dev/troubleshooting/container-networking)
