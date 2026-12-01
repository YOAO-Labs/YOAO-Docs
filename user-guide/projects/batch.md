---
audience: [project_admin]
type: how-to
status: stable
last_reviewed: 2026-12-01
---

# 批次与分配

批次（Batch）是项目内任务切片、人员分工、审核与归档的基本单位。

## 切批规则与按 Scene 分包

- **切批约束**：仅作用于「未归类任务」（关联大数据集超同步阈值默认 2,000 时异步建题，建完前横带不可见）。可切 **1–100 批**（顺序或打乱），**份数不能超过当前可切任务数**，否则拒绝。批次创建后不支持「往已有批次追加任务」。
<span id="按-scene-分包" aria-hidden="true"></span>

- **按 Scene 分包**：Scene 模式项目不提供随机/顺序切批，仅支持按 Scene 建包（新建项目向导关联时自动执行）：
  - 1 个 Scene = 1 个批次，批内任务按 `frame_index` 升序排列并写入 `sequence_order`；
  - 缺失 Scene 的未归类任务归入单独「无 scene」批次便于排查。

## 批次状态机与流转权限

<ExcalidrawDiagram
  src="/diagrams/shared/state-machines/batch-lifecycle.svg"
  alt="批次从草稿激活，可经 AI 预标或人工标注进入审核，审核后通过、退回或归档，并支持项目负责人恢复"
  caption="批次状态：自动推进、人工操作与项目负责人恢复路径"
/>

| 状态 | 含义 | 自动触发 | 手工迁移与角色 |
| --- | --- | --- | --- |
| `draft` | 草稿，未投入生产 | — | owner 激活 → `active`（需有任务且已派标注员） |
| `active` | 就绪待标 | AI 预标非全败 → `pre_annotated`；任一任务进 `in_progress`/`rejected` → `annotating` | reviewer 可整批退回；owner 可归档 |
| `pre_annotated` | AI 预标完成待接管 | 任一任务进 `in_progress`/`rejected` → `annotating` | owner 填理由退回 `active` 或归档 |
| `annotating` | 标注进行中 | 批内无 `pending`/`in_progress`/`rejected` → `reviewing` | 标注员整批送审（把批内 `pending`/`in_progress` 全送审）；reviewer 可整批退回；owner 可归档 |
| `reviewing` | 审核中 | — | reviewer 通过 → `approved` / 退回 → `rejected`（不可直接归档） |
| `approved` | 审核通过 | — | owner 归档，或填理由重开审核 → `reviewing` |
| `rejected` | 驳回返工 | — | owner 重新激活 → `active`，或填理由重开审核 / 归档 |
| `archived` | 已归档结束 | — | owner 填理由撤销归档 → `active` |

> `draft` 与 `reviewing` 不能直接归档；逆向迁移（`archived→active`、`approved→reviewing`、`rejected→reviewing`、`pre_annotated→active`）均需填写原因。

## 分配人员与批量操作

- 每批指定 1 名标注员和 1 名审核员（可只改其一，另一职责不变）；接收账号须启用且具备该项目对应角色。
- 单批改派、多选重派和「按项目分派批次」（默认仅填补未分派批次，勾「覆盖全部批次」才替换已有负责人，跳过已归档批次）均先展示前后对比及待办条数预览（标注待办 = `pending`/`in_progress`/`rejected`，审核待办 = `review`，不代表工时）；确认前批次或负载变更须重新预览。

<DocsVideo
  src="/media/projects/batch-bulk-actions.mp4"
  poster="/media/projects/batch-bulk-actions-poster.webp"
  alt="多选批次后显示批量通过和批量驳回工具栏"
  caption="多选批次批量通过/驳回并保留结果摘要。"
/>

- **批量操作权限与校验**：owner 可批量激活（仅 `draft` 且有任务+标注员）、归档、重派、删除；reviewer（含超管）可对 `reviewing` 批次批量通过/驳回。部分不满足条件的批次跳过并在摘要中列明。

## 锁定、整批退回、重置到草稿与删除

| 操作 | 作用与数据后果 | 关键限制 |
| --- | --- | --- |
| **锁定 / 解锁**（owner） | **软暂停**：阻止派新题、跳过自动状态推进；**不撤已有任务锁，不改只读** | 不支持批量锁/解；非彻底冻结 |
| **整批退回**（reviewer） | 对 `active`/`annotating`/`reviewing` 写入退回反馈；仅已送审与已通过任务回待标，其余不变，保留历史标注 | 仅专用整批退回入口生效，普通状态迁移不重置任务 |
| **重置到草稿**（owner） | 批次归 `draft`、任务回 `pending`、清任务锁与审核记录、**保留人工标注**、清除 AI 预标并停用已采纳 AI 标注、清失权非单独分派 | 须填 ≥ 10 字审计原因 |
| **删除 / 强制删除**（owner） | 任务全回 `pending` 并解绑成未归类、**保留人工标注**、清除 AI 预标及已采纳 AI 标注、**审核结论清零** | 含非 `pending` 或预标过的批次默认拦截，须单独强制删除（批量删除跳过）；`B-DEFAULT` 不可删 |

## 批次导出边界

- 导出权限限项目质检员、负责人与超管（标注员/观察者不可下载整批标注）。
- 格式与回源脚本同项目导出（见[数据导出格式](../reference/export-formats)）；注意：**nuScenes 批次导出要求包含完整 Scene**，截断 Scene 的批次在预检阶段即拒绝；KITTI 3D 须显式选定相机通道。
- 大批次（十万级任务）走后台分块流式打包，与小批次体验一致。

> **尚未上线能力**：批量锁定/解锁、锁定后强禁持锁编辑、批次级共识（IAA）与智能切批。
