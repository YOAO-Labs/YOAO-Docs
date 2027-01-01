# YOAO Docs

YOAO 多模态 AI 辅助标注平台的官方文档站，基于 VitePress 构建，发布地址为 [https://yoao-labs.github.io/YOAO-Docs/](https://yoao-labs.github.io/YOAO-Docs/)。

## 跨仓库协同结构

站点内容与自动化脚本聚合来自两个上游代码仓库的事实源（插件作者 SDK 源码已随主仓维护于 `YOAO/packages/plugin-sdk-{python,js}`）：

| 仓库 | 环境变量 | 同步产物 |
| --- | --- | --- |
| [YOAO](https://github.com/YOAO-Labs/YOAO) | `YOAO_REPO_PATH`（默认同级 `../YOAO`） | OpenAPI 快照、CHANGELOG、快捷键、工作台设置、路由索引、环境变量、Echo 代码片段，以及 `yoao-plugin-sdk`（Python）与 `@yoao/plugin-sdk`（JS/TS）版本、extra 与导出清单 |
| [YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins) | `YOAO_PLUGINS_REPO_PATH`（默认同级 `../YOAO-Plugins`） | 官方插件目录（13 个插件）、Ultralytics / LibreYOLO 训练器参数参考表 |

## 本地预览与构建

```bash
pnpm install
YOAO_REPO_PATH=/path/to/YOAO pnpm dev
```

执行完整文档生成、校验与生产构建（需 Python >=3.10 与 `pydantic>=2.5` 以运行训练参考生成脚本）：

```bash
YOAO_REPO_PATH=/path/to/YOAO \
YOAO_PLUGINS_REPO_PATH=/path/to/YOAO-Plugins \
bash -c '
  pnpm gen:plugins &&
  pnpm gen &&
  pnpm gen:env-vars &&
  pnpm gen:training &&
  pnpm check:all &&
  pnpm check:plugins-codegen &&
  pnpm check:training &&
  DOCS_BASE=/YOAO-Docs/ pnpm build
'
```

## 跨仓库同步

`YOAO` 与 `YOAO-Plugins` 更新后，通过 `repository_dispatch`（`yoao-docs-sync`、`yoao-plugins-docs-sync`）触发 `.github/workflows/docs-sync.yml` 自动刷新受跟踪生成文件并部署 GitHub Pages。工作流保持单一并发组 `docs-sync`（`cancel-in-progress: false`）：自动同步读取两源最新默认分支，手动触发则固定到解析出的提交 SHA。

`scripts/sync-generated-docs.sh` 在生成前先刷新 `origin/main`，无差异时不创建 PR；同一基线和生成内容会复用已有机器人 PR。快进前复核 `main`、PR head、两源 SHA、`Docs validation` 回执和 `yoao-sdk-gate` 提供的 `SDK integration`；若基线推进或快进被拒，脚本在最新 `origin/main` 上重新生成并重新验证新提交（有限次重试，不复用旧绿灯、不强推，仅关闭已确认被替代的机器人 PR）。快进完成后校验 `docs-synced` 回执；超出重试上限或检查失败时保留失败证据并停止。
