---
audience: [dev, ops]
type: reference
status: stable
last_reviewed: 2026-12-01
---

# 独立素材探测协议

`apps/media-probe` 处理视频元数据、帧时间表与分块 packet 样本，直接接收二进制字节，不依赖平台 DB/Redis/对象存储凭据。独立暴露 `/openapi.json`（不进主 API `/api/v1` 或公开 SDK），认证使用专用 `Authorization: Bearer $MEDIA_PROBE_TOKEN`（平台 JWT/API key 不可替代）。本地启动见 [media-probe](https://github.com/YOAO-Labs/YOAO/tree/dev/apps/media-probe#run-locally)。

## 端点契约

所有 `POST` 必须为 `Content-Type: application/octet-stream`（原始字节，禁发 JSON/路径/URL；原生探测限 file/pipe 协议，不拉取内嵌网络引用）：

| 端点 | 响应 | 关键规则 |
| --- | --- | --- |
| `POST /v1/metadata` | `VideoMetadata` JSON | 时长 ms、帧率、帧数、宽高、codec（未知显式 `null`） |
| `POST /v1/frames` | NDJSON (`VideoFrameRecord`) | `frame_index` 从 0 连续递增，含时间戳、关键帧、字节偏移 |
| `POST /v1/packets?start_frame=N` | NDJSON (`PacketSampleRecord`) | 按解码序返回，`frame_index` 为 PTS 唯一排名 + 非负 `start_frame` |
| `GET /health` / `GET /openapi.json` | 健康 JSON（免认证）/ 规范契约 | `/health` 不代表长视频容量通过 |

## NDJSON 流完整性与预算

- 每行为 UTF-8 JSON + LF；流尾必须含 `StreamComplete`（`type="complete"`, `count`, 小写 hex `sha256`）。`sha256` 覆盖全部数据行原始字节含 LF（不含完成行；空流取空串摘要）。消费方须严格校验顺序、数量与摘要，缺尾/不符/断流一律拒绝，完成前不替换持久帧索引。
- **预算**：默认单文件上限 **1 GiB**（流式落临时文件，但完整 ffprobe 结果仍占内存）、单行上限 **64 KiB**、ffprobe 子进程超时 **30s**。
- **错误码**：`400`/`401` `invalid_request` · `413` `file_too_large` · `422`/`500` `probe_failed` · `504` `probe_timeout`。
- **平台路由**：配置 `MEDIA_PROBE_URL`（超时 `MEDIA_PROBE_TIMEOUT_SECONDS`）启用远程模式，**远程失败不自动回退本地**；授权、源读取与 SQL 事务仍归原调用方。
