---
audience: [dev]
type: explanation
status: stable
last_reviewed: 2026-10-19
---

# 已接受作业的媒体输入

已接受的推理与训练作业必须固定自身输入，不能在执行阶段重新解析「Task 当前指向哪个文件」。本页记录各路径的输入冻结现状、原生输入合同与剩余迁移边界。

## 各消费路径输入冻结现状

| 消费路径 | 已固定事实 | 仍依赖当前来源 / 待迁移边界 |
| :--- | :--- | :--- |
| **工作台单图 / 普通图片批量（含 Scene 单图）** | 作业/幂等身份、Task 版本与来源绑定、Assets 代次/快照、清单摘要与版本化副本（`VersionId`/SHA/大小） | 最终写入复核当前来源与权限；完整 Jobs 恢复与推理协议持续收口 |
| **场景单位 / 文字 / 点云多相机等批量路径** | 原执行参数、Task 范围与受控模型身份 | 尚未接入普通图片清单 |
| **视频逐帧预标注** | 原 Job 成员、来源、采样、版本化原视频、选中时间表、计划与帧摘要 | 最终写入复核当前来源与权限（目前仅单检测阶段） |
| **视频跟踪与修正** | Labeling 同事务固定来源、提示、种子、标注版本、范围与网格；准备后固定原片版本与时间表 | 各窗读同一保留原片，暂存/采纳复核来源与权限 |
| **训练数据版本准备 / 执行与评估** | 准备记录 Task/标注/类别/Scene/ETag/大小/VersionId；就绪后训练与评估消费 Learning 自身保留副本 | 准备尚需跨 owner 统一受理快照；评估「当前源」比较刻意读取当前来源 |

## 最终写入来源检查与训练副本边界

- **Task 来源围栏**：推理前 `LabelingWriteScope` 记录来源代次、素材关联、路径与文件类型；最终写入持 Task 行锁复核，换源（即使路径改回原值）一律以 `prediction_source_changed` 拒绝；逐帧重试序列化原作用域，缺绑定的旧消息以 `labeling_write_scope_unknown` 拒绝。
- **训练副本分离**：Assets 管原始来源与代次，Learning 管训练版本与独立保留副本（首次物化条件 GET 校验后保存自有副本，就绪后不再回读 Assets 当前源）。

## 原生输入与清单合同

- **单图输入合同（`aap-assets-inputs/v1`，[ADR-0107](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0107-versioned-accepted-media-inputs.md)）**：与图片派生共用 Assets Media 进程，副本存独立版本化桶（URL 绑具体 `VersionId`，ROI 同版本核对 SHA/大小）。控制端 52 项、图片 Worker 10 项、清理端 8 项 SQL 能力；输入/attempt/垃圾/标注 pin 四张 native 表由 `app/db/native_schema.py` 保护，不受 ORM autogenerate 误删。仍有预测、标注或可重试失败项引用时保留副本，无引用后进入 `30 天`保留期。
- **普通图片批量清单（`aap-assets-input-manifest/v1`，[ADR-0108](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0108-bulk-image-input-manifests.md)）**：新增 header/member 两张 native 表，与 Job 同事务固定完整选择（显式选择限 `200` 项，控制分页每页 `≤100` 项且 `≤2 MiB`）。准备在 Job 认领前每批最多处理 `100` 个未完成成员，全部就绪或永久失败才封存；执行逐题下载核验后再覆盖旧预测，永久失败成员保留旧预测。升级前须排空缺清单身份的旧 Scene 图片批量作业。
- **视频跟踪与修正原片输入（`aap-assets-video-tracker-inputs/v1`，[ADR-0110](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0110-retained-tracker-video-inputs.md)）**：`/v1/video-tracker-inputs/{input,prepare,reference}` 在创建规范 `video_tracker_jobs` 事务内固定来源、范围、提示与采样网格，逐窗刷新指向同一 `VersionId` 的链接；输入就绪前作业保持 `queued`。采纳时核对当前审核者并在同事务为每条受影响标注登记原片 pin；升级前须排空缺快照的旧活动/待审跟踪作业。
- **逐帧视频证据与恢复**：帧预测通过 `extra.accepted_video_input` 记录原输入 Job、计划/时间表摘要、原视频 SHA 与帧 SHA，当前执行由 `accepted_video_execution_job_id` 记录；失败项重试验证原视频与精确帧版本（缺证据的旧逐帧失败项拒绝）；每段首次统计与进度计数由同一 Redis 操作记录以防重复投递误计。Media 心跳在原期限内重试临时繁忙，不把单次锁竞争误判为失租。

## 输入合同七项不变量

1. 受理先建持久身份再固定完整选择与输入，区分重放与新提交。
2. 每项输入绑定 Task 版本、来源代次/快照、对象 ETag/`VersionId`/大小与内容摘要，连同类别/标注/Scene/时间表由各自 owner 固定。
3. 对象 I/O 均在数据库业务锁外执行，结束后以捕获事实复核；失败不静默切回当前源。
4. 向无条件读取能力的后端交付固定版本或不可变副本，消除 HEAD 与 GET 间竞态。
5. 推理多阶段、ROI、逐帧、跟踪与重试消费同一受理输入；裁剪缓存不证明根输入已冻结。
6. 捕获输入不授予写权限；最终写入继续复核当前账号、项目、锁与作业状态。
7. 原件、保留副本、临时派生与未确认输出各归其 owner 管理，不靠读取当前状态补造历史输入身份。

完整模块边界见[模块部署状态](./module-deployment)与[媒体接口](/api/guides/assets-media)。
