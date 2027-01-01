---
title: 编写与维护文档
description: YOAO-Docs 文档页面的结构选型、锚点稳定性、媒体放置规范与唯一事实源原则
audience: [dev]
type: how-to
status: stable
last_reviewed: 2027-01-01
---

# 编写与维护文档

`YOAO-Docs` 页面选型、锚点契约、媒体规范、唯一事实源与校验命令。

<span id="choose-the-page-shape" aria-hidden="true"></span>

## 选择页面体裁

每页只服务一类目标，不跨栏目复制整篇正文（权威解释放归属页，其他处通过链接指向）：

| 体裁      | 开篇重点               | 目录                                                          |
| --------- | ---------------------- | ------------------------------------------------------------- |
| Tutorial  | 达成结果、前置条件与步骤 | `dev/tutorials/`、`plugins/sdk/`、`user-guide/`               |
| How-to    | 目标与最短安全操作路径 | `dev/how-to/`、`plugins/manage/`、`ops/runbooks/`             |
| Reference | 速查表、精确字段与规则 | `dev/reference/`、`plugins/protocols/`、`api/guides/`、`sdk/` |
| Concepts  | 边界关系、模块职责与决策 | `dev/concepts/`                                               |
| Runbook   | 症状、定位、恢复与验证 | `ops/runbooks/`                                               |

主仓 `YOAO/DEV.md` 只保留本地命令与专题入口（由 `scripts/checks/check-dev-guide.mjs` 限制行数与体积），长篇指南/排障/架构放 `YOAO-Docs`，仓内子应用与 CI 细则放所属 `README.md` 或 `docs/ci/`，历史验收留 Git 历史。

<span id="open-with-the-readers-next-action" aria-hidden="true"></span>

## 以行动开篇

单页单 H1 + 简短导语；Tutorial / How-to 将预期结果与前置条件放在截图与背景前，步骤用原生有序列表 `1. 2. 3.`，预期结果与风险提示紧跟对应步骤。

<span id="keep-headings-and-anchors-stable" aria-hidden="true"></span>

## 保持标题与锚点稳定

- 已有标题 ID 视作公开外部契约；重命名改变生成 ID 时，用隐藏 span 保留旧 ID（同页 ID 必须唯一）：

```md
<span id="old-section-name" aria-hidden="true"></span>

## 当前章节标题
```

- 章节标题不写发布版本号（如 `v0.x.y`）。同域优先相对路径（`../how-to/add-page`），跨域用根路径（`/api/guides/tasks-and-annotations`）。

<span id="place-media-beside-the-operation" aria-hidden="true"></span>

## 媒体与截图规范

- 媒体紧跟对应步骤，写清 `alt`/图注，关键限制写正文而不只放图。
- 同时有亮/暗两套截图时放入 `doc-theme-images`（亮前暗后，禁止连续平铺）；可选长内容或窄屏变体放 `<details>`（必选步骤与安全警告禁折入）。

```md
<div class="doc-theme-images">

![登录页](./images/login.png)

![暗色模式下的登录页](./images/login.dark.png)

</div>
```

<span id="use-native-containers-for-meaning" aria-hidden="true"></span>

## 原生语义容器

使用 VitePress 原生 `::: tip` / `::: warning` / `::: danger`；`::: code-group` 仅用于等价替代命令，不折顺序步骤。

<span id="respect-canonical-sources" aria-hidden="true"></span>

## 唯一事实源（Canonical Sources）

切勿手改 `*.generated.md` 或自动生成标记块，全部走对应生成脚本：

| 真值来源                                                       | 同步命令                                               |
| -------------------------------------------------------------- | ------------------------------------------------------ |
| `YOAO/apps/api/openapi.snapshot.json`                          | `YOAO_REPO_PATH=... pnpm gen`（`pnpm check:codegen`）  |
| `YOAO/.env.example`                                            | `pnpm gen:env-vars`                                    |
| `YOAO` 工作台设置真源（`workbenchSettingsFields.ts` 等）       | `pnpm gen:settings`                                    |
| `YOAO` 插件 SDK（`packages/plugin-sdk-{python,js}`）与 `YOAO-Plugins` | `YOAO_REPO_PATH=... YOAO_PLUGINS_REPO_PATH=... pnpm gen:plugins`（`pnpm check:plugins-codegen`） |
| 训练参考与模型目录                                             | `python3 scripts/generate-training-reference.py --check` |
| 截图/录屏与 `<ExcalidrawDiagram>`                              | 见[按需截图与录屏](./update-screenshots) · [更新 Excalidraw 图表](./update-excalidraw-diagrams) |

<span id="run-the-focused-checks" aria-hidden="true"></span>

## 定向校验

```bash
pnpm exec prettier --check <changed-files>
pnpm check:frontmatter
pnpm check:all
DOCS_BASE=/YOAO-Docs/ pnpm build
git diff --check
```

- 跨仓一致性检查：`pnpm check:codegen`、`pnpm check:plugins-codegen`、`python3 scripts/generate-training-reference.py --check`。
- 导航或媒体改动后加跑 `pnpm check:nav` 与 `node scripts/check-orphan-images.mjs --strict`。
- 阅读版式或大规模结构调整回归：

```bash
node scripts/check-reading-layout.mjs capture http://127.0.0.1:5173/ /tmp/docs-reading-anchors.json
node scripts/check-reading-layout.mjs verify http://127.0.0.1:5173/ /tmp/docs-reading-anchors.json
```
