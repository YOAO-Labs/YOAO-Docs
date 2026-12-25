---
audience: [dev]
type: how-to
status: stable
last_reviewed: 2026-12-23
---

# 发布流程

## 版本号

[Semantic Versioning](https://semver.org/lang/zh-CN/) `MAJOR.MINOR.PATCH`：

- **MAJOR** — 破坏性 API 变更
- **MINOR** — 新功能（向后兼容）
- **PATCH** — 修 bug

`CHANGELOG.md` 是应用版本号的唯一真值。每次发布都要在同一个 release commit 中同步：

- `apps/api/app/config.py` 的 `app_version`
- `apps/api/pyproject.toml` 的 `project.version`
- `apps/web/package.json` 的 `version`

`apps/api/uv.lock` 由 `uv lock` 刷新；`apps/api/openapi.snapshot.json` 由 OpenAPI 生成流程刷新，不手改。

## 发布渠道与制品 {#distribution}

先按产品选择仓库，再核对标签、清单和摘要。应用标签不决定 SDK 或插件的版本。

| 交付物 | 发布位置 | 验收依据 |
| --- | --- | --- |
| 平台 | [YOAO 标签](https://github.com/YOAO-Labs/YOAO/tags)与 [GitHub Releases](https://github.com/YOAO-Labs/YOAO/releases) | 正式标签指向 `main` 上的发布提交。检出该标签并初始化子模块，按 [Compose 部署](../ops/deploy/docker-compose)构建 API、Web。GitHub 自动生成的源码归档不是安装程序。 |
| 平台 Python SDK、CLI、TUI | [YOAO/packages/python-sdk](https://github.com/YOAO-Labs/YOAO/tree/dev/packages/python-sdk) 维护 `yoao-sdk`。[Plugin-SDK Releases](https://github.com/YOAO-Labs/Plugin-SDK/releases) 提供配套候选 wheel | 以指定发布的 `manifest.json` 为准。`yoao_sdk-*.whl` 和 `yoao_plugin_sdk-*.whl` 是不同包。`yoao --version` 中的平台目标不是 SDK 版本。 |
| 插件开发工具 | [Plugin-SDK](https://github.com/YOAO-Labs/Plugin-SDK) 的 `packages/python` 与 `packages/js` | Python 用 `yoao-plugin-sdk`，JavaScript 用 `@yoao/plugin-sdk`。只有实际发布的附件才可下载，不能从包名推断公共 PyPI 或 npm 已有正式版本。 |
| 官方插件 | [YOAO-Plugins 目录](https://github.com/YOAO-Labs/YOAO-Plugins/blob/main/catalog-index.json) 和 [Releases](https://github.com/YOAO-Labs/YOAO-Plugins/releases) | 默认目录跟踪 `main`。按目标系统、架构、设备和 Python 版本匹配制品。独立安装包按目录中的 `package_url` 和摘要下载；容器按清单里的镜像引用和摘要拉取。权重按各自来源及许可获取。 |
| 文档、OpenAPI 与媒体 | [YOAO-Docs 源码](https://github.com/YOAO-Labs/YOAO-Docs) 发布到 [GitHub Pages](https://yoao-labs.github.io/YOAO-Docs/) | [在线 OpenAPI](https://yoao-labs.github.io/YOAO-Docs/openapi.json) 随站点同步。核对某次平台发布时使用该标签的 `apps/api/openapi.snapshot.json`。 |

下载 SDK 时，附件地址为 `https://github.com/YOAO-Labs/Plugin-SDK/releases/download/<tag>/<文件名>`。`scripts/ci/fetch-python-artifacts.py` 内置默认锁定清单 URL（也可通过 `YOAO_INFERENCE_MANIFEST` 或 `--plugin-manifest` 显式覆盖），先核对清单摘要，再核对 wheel。不要用最新预发布替代锁定的清单。

[官方插件发布工作流](https://github.com/YOAO-Labs/YOAO-Plugins/blob/main/.github/workflows/plugin-python.yml)发布的独立包位于 `YOAO-Plugins` 的 `uv-<提交 SHA>` Release，配套 `SHA256SUMS`。目录列出插件不代表当前目标已有可下载的包或有权拉取镜像。缺少匹配制品时，不要拼接 URL 或复用其他设备的包。

[候选验证工作流](https://github.com/YOAO-Labs/YOAO/actions/workflows/release-verify.yml)只上传 Actions 工件，包括 API 和 Web 镜像归档、Web 与 SDK 验证报告以及 `rc-verification-receipt.json`。验证通过不会推送正式镜像或创建发布附件。安装后的文件归属见[宿主机与 SSH 端点](../ops/deploy/ml-backend-maintenance#artifact-paths)。

## 流程

1. 在发布分支同步代码与依赖，运行完整本地门禁：
   ```bash
   pnpm install
   pnpm codegen
   pnpm format:check
   pnpm test
   pnpm typecheck
   pnpm lint
   pnpm build:web
   cd apps/api
   DATABASE_URL="$RELEASE_TEST_DATABASE_URL" \
   TEST_DATABASE_URL="$RELEASE_TEST_DATABASE_URL" \
   REDIS_URL="$RELEASE_TEST_REDIS_URL" \
   TEST_REDIS_URL="$RELEASE_TEST_REDIS_URL" \
   PYTHONDONTWRITEBYTECODE=1 uv run pytest -p no:cacheprovider
   ```
   `RELEASE_TEST_DATABASE_URL` 必须指向当次创建的临时数据库，`RELEASE_TEST_REDIS_URL` 必须指向空的专用 Redis DB。
2. 把 `CHANGELOG.md` 的 `Unreleased` 折叠为当次日期版本，并在顶部留一个新的空 `Unreleased`。条目按 Keep a Changelog 的 `Added`、`Changed`、`Deprecated`、`Removed`、`Fixed`、`Security` 分类，空类别省略。
3. 同步三个手工版本源，然后刷新 lock 和 OpenAPI：
   ```bash
   cd apps/api && uv lock && cd ../..
   pnpm openapi:export
   pnpm openapi:check
   ```
   OpenAPI 在发布变更中只允许 `info.version` 不同。
4. 运行文档影响、文档构建、bundle size 和仓库当时配置的全部 required CI checks。测试数据库必须是专用临时库，不得对开发库执行 Alembic downgrade。
5. 提交 release commit 并推送 PR；新 HEAD 的 required checks 全部通过后 merge。
6. 正式发布前可先打预发布标签 `v<version>-rc.<n>`（或手动触发 `.github/workflows/release-verify.yml`）运行**发布候选制品隔离验证**（[ADR-0216](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0216-tiered-ci-weekly-full-and-rc-verification.md)）：由 `scripts/ci/verify-release-artifacts.py` 与 `scripts/ci/release-gate.py` 针对实际构建的 API/Web 镜像、前端 `dist` 与 Python SDK sdist/wheel 执行全新安装、升级迁移（`scripts/validate_migrations.py`）、受限角色权限抽查、离线备份恢复抽查、SDK 分发验收与真实容器 HTTP 冒烟，产出 `rc-verification-receipt.json`。任一检查失败或存在未关闭的 `ci-nightly` 阻断 issue 时仅阻断发布，不影响日常 PR 与 `dev` 合并。
7. 在最终进入 `main` 的 commit 上打正式 tag，不在 feature branch 提前打 tag：
   ```bash
   git tag v<version> <main-release-commit>
   git push origin refs/tags/v<version>
   ```
8. 刷新运行栈，确认 `/health` 报告当次版本，Celery worker 加载新代码，GPU release latch 与 effective mode 没有被发布步骤改变。
9. （可选）GitHub Release 复用 CHANGELOG 当次段落。

## CHANGELOG 风格

参考现有条目（`/CHANGELOG.md`）：每个版本写明改了什么以及用户为什么会在意。**不要**只写一行「升级版本」，也不新增 Keep a Changelog 之外的分组。

## 数据库迁移

涉及数据库变更时，在 CHANGELOG 适用分组内写明迁移版本、升级步骤和回退策略。空库与历史库使用不同的[迁移入口](../ops/upgrade-guide#baseline)。

## 文档同步

发布前确认：

- [ ] CHANGELOG 顶部最新版本段落
- [ ] API、Web 与 lock 的版本副本一致
- [ ] `apps/api/openapi.snapshot.json` 与代码一致（`pnpm openapi:check`）
- [ ] `YOAO-Docs` 中受影响的页面已更新
- [ ] `YOAO-Docs` 的 `pnpm check:all` 与 `pnpm build` 通过
- [ ] ADR：如有架构决策，新增 `docs/adr/0XXX-*.md`

若本次发布明确更新文档截图、GIF、视频或封面，按[按需截图与录屏](./how-to/update-screenshots)核对涉及的素材、引用、实际播放及隐私。文档构建和文件引用检查不能代替内容复核；未改动的媒体无需重拍。检查通过不等于自动发布。
