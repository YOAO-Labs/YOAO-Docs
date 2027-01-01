---
audience: [dev]
type: how-to
status: stable
last_reviewed: 2027-01-01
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
- `apps/desktop/package.json` 的 `version`

`apps/api/uv.lock` 由 `uv lock` 刷新；`apps/api/openapi.snapshot.json` 由 OpenAPI 生成流程刷新，不手改。可使用 `python3 scripts/ops/prepare-release.py <version>` 自动同步上述文件。

## 发布渠道与制品 {#distribution}

先按产品选择仓库与渠道，再核对标签、清单和 `SHA256SUMS`。应用标签不决定 SDK 或插件的版本。全组织跨平台制品统一采用 `macos` / `linux` / `windows` 与 `amd64` / `arm64` 架构命名。

| 交付物 | 发布位置 | 验收依据 |
| --- | --- | --- |
| 平台容器镜像 | GHCR：`ghcr.io/yoao-labs/yoao-api`、`ghcr.io/yoao-labs/yoao-web` | 候选阶段由 `release-verify.yml` 推送候选镜像并记录 digest；正式发布由 `release-publish.yml` 按已验摘要晋级打标，不重复构建。 |
| 平台总交付 | [YOAO GitHub Releases](https://github.com/YOAO-Labs/YOAO/releases)（`YOAO v<version>`） | 随附 `openapi.snapshot.json`、`rc-verification-receipt.json` 与 `SHA256SUMS`，并列出同版本 GHCR 镜像摘要。GitHub 自动生成的源码归档不是安装程序。 |
| 桌面预览版（Pre-release） | [YOAO GitHub Releases](https://github.com/YOAO-Labs/YOAO/releases)（`YOAO Desktop v<version>-YYYYMMDD`，Pre-release 置顶，不抢占 `Latest`） | 由 `desktop-package.yml` 产出 `yoao-desktop-<version>-YYYYMMDD-<macos\|linux\|windows>-<amd64\|arm64>.*` 与统一 `SHA256SUMS`；桌面端正式 GA 后可在 `release-publish.yml` 启用合并发布。 |
| 平台 Python SDK、CLI、TUI | [PyPI `yoao-sdk`](https://pypi.org/project/yoao-sdk/)（由 `YOAO` 仓 `sdk-publish.yml` 通过 OIDC 发布，`sdk-v*` 标签） | 源码维护在 [YOAO/packages/python-sdk](https://github.com/YOAO-Labs/YOAO/tree/dev/packages/python-sdk)。`yoao-sdk` 与 `yoao-plugin-sdk` 是不同包；`yoao --version` 中的平台目标不是 SDK 版本。 |
| 插件开发工具 | [PyPI `yoao-plugin-sdk`](https://pypi.org/project/yoao-plugin-sdk/) 与 [npm `@yoao/plugin-sdk`](https://www.npmjs.com/package/@yoao/plugin-sdk)（由主仓 `YOAO` 的 `plugin-publish.yml` 通过 OIDC 发布，`plugin-sdk-v<X.Y.Z>` 标签）并归档至 [YOAO GitHub Releases](https://github.com/YOAO-Labs/YOAO/releases)（`--latest=false`）。 | 源码维护在 `YOAO/packages/plugin-sdk-{python,js}`。仅发布 SDK 包（wheel、sdist、`.tgz` 与 `SHA256SUMS`），不发布容器镜像。预发布使用 PEP 440（`X.Y.ZrcN`）与 npm `next` 标签，两个 SDK 发布序列彼此独立，不跟随平台应用版本。历史旧版（`v0.1.0` 至 `v0.4.0`）只读保留于旧仓 Releases。 |
| 官方插件 | [YOAO-Plugins 顶层目录](https://github.com/YOAO-Labs/YOAO-Plugins/blob/main/catalog-index.json) + 增量批次 [Releases](https://github.com/YOAO-Labs/YOAO-Plugins/releases)（`catalog-YYYY.MM.DD`） | `main` 分支维护唯一顶层目录；每次变更仅打包并上传发生变化的插件与 `SHA256SUMS`，未变更插件保持原有 Release URL 不变。权重按各自来源及许可按需下载并校验 SHA-256。 |
| 文档、OpenAPI 与媒体 | [YOAO-Docs 源码](https://github.com/YOAO-Labs/YOAO-Docs) 发布到 [GitHub Pages](https://yoao-labs.github.io/YOAO-Docs/) | [在线 OpenAPI](https://yoao-labs.github.io/YOAO-Docs/openapi.json) 随站点同步。核对某次平台发布时使用对应标签的 `apps/api/openapi.snapshot.json`。 |

[官方插件发布工作流](https://github.com/YOAO-Labs/YOAO-Plugins/blob/main/.github/workflows/plugin-python.yml)支持通过 `plugins` 参数按需增量打包单个或多个插件，产出 `catalog-YYYY.MM.DD` Release（标题 `YOAO Plugins Catalog YYYY.MM.DD`）并回写顶层 `catalog-index.json`。目录列出插件不代表当前目标已有可下载的包或有权拉取镜像；缺少匹配制品时，不要拼接 URL 或复用其他设备的包。

[候选验证工作流](https://github.com/YOAO-Labs/YOAO/actions/workflows/release-verify.yml)验证 API/Web 镜像、Web `dist` 与 Python SDK，产出 `rc-verification-receipt.json`（默认推送候选镜像到 GHCR 供正式发布按摘要晋级）。`weekly-gate` 接受 `dev` 分支上最近一次完整全量 CI（周定时 `schedule` 或手动全量 `workflow_dispatch`，后者会自动收敛已修复的 `ci-nightly` 阻断 issue）。正式发布时由 [release-publish.yml](https://github.com/YOAO-Labs/YOAO/actions/workflows/release-publish.yml) 校验 RC 收据、晋级 GHCR 镜像、打包三端桌面安装程序并创建 `YOAO v<version>` Release。安装后的文件归属见[宿主机与 SSH 端点](../ops/deploy/ml-backend-maintenance#artifact-paths)。

### 桌面端签名与校验策略 {#desktop-signing}

详见主仓 [CODE_SIGNING_POLICY.md](https://github.com/YOAO-Labs/YOAO/blob/dev/CODE_SIGNING_POLICY.md)：

- **Linux AppImage**：由 `desktop-package.yml` 自动使用 YOAO 独立 OpenPGP 公钥（`apps/desktop/packaging/keys/yoao-release-signing-key.asc`，指纹 `ADE6955DA4CC30FD8C5EAE5A2EC0BD46F9558E95`）生成分离签名，下载后同时核对 `SHA256SUMS` 与 GPG 签名。
- **Windows 安装程序与便携包**：当前预览版尚未获得 SignPath Foundation 审批（`Get-AuthenticodeSignature` 预期为 `NotSigned`），发布页通过 `SHA256SUMS` 校验文件完整性；未来启用签名后范围仅覆盖 NSIS 安装程序（`*-windows-amd64-setup.exe`）与源码编译的 Rust 宿主 `resources\bin\yoao-host.exe`（排除 `electron.exe` 及第三方运行时/DLL），且仅限 GitHub-hosted runner 上的 `desktop-package.yml` 产出物送签。
- **macOS**：`.dmg` 随附 `SHA256SUMS`，且 `strict_release=true` 门禁核验内嵌运行时、签名/公证与许可合规（macOS 内嵌 LGPL FFmpeg 不含 `libx264`，使用 OpenH264 编码，见 [ADR-0222](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/adr/0222-personal-runtime-dependencies.md)）。

## SDK 发布与下游更新 {#sdk-rollout}

纯主仓（含 `yoao-sdk`、`yoao-plugin-sdk`、`@yoao/plugin-sdk` 与平台宿主）改动直接由主仓原生 CI（`CI / Python SDK`、`CI / Plugin SDK 3.10|3.11|3.12`、`CI / Lint`、`CI / Web`）验证，无需声明跨仓联测。只有下游 `YOAO-Plugins` 或 `YOAO-Docs` 需要同步适配未发布契约时才声明三仓联测。

### 跨仓候选联测

在 YOAO 的 PR 或开放跟踪 issue 正文中按[快照声明](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/ci/sdk-integration.md#sdk-联测快照)指定 `sdk-integration.id` 和可选的下游配套 PR（仅 `YOAO-Plugins`、`YOAO-Docs`）。进入主仓 **Actions → SDK integration**，从 `dev` 运行，`root` 填主仓编号，首次 `registration` 填 `new`，后续填上次成功上传快照的运行 ID，即使后续验证失败也不重新登记。工作流冻结 `YOAO`、`YOAO-Plugins`、`YOAO-Docs` 三个源码提交，从 `YOAO` 同一提交一次构建两个候选 wheel、平台 sdist 和插件 npm 包。各候选作业校验同一份制品清单，文档按 `YOAO` 与 `YOAO-Plugins` 两仓冻结源码生成并检查，不部署。

检查 `sdk-integration` 快照和 **Compare SDK tracks** 的两个独立结果：

- **Candidate**：检查当次 `sdk-bundle` 和各项回执。输入、制品清单摘要、运行 ID、尝试次数和实际提交必须一致。
- **Released**：独立检出并按 `YOAO-Plugins` 已提交的正式锁安装，不下载候选制品。`public-python` 和 `public-javascript` 另测公开 PyPI 与 npm 组合。查看 `sdk-released-<attempt>-<suite>` 中的版本、来源、摘要和安装、依赖检查、启动、契约结果；未执行不算通过。

两轨必须在同一次尝试中都通过。若候选通过、正式失败，先核对正式包与实际使用的契约，不要用候选覆盖正式安装。提交漂移、配套成员消失或制品不一致时，核对关联关系并完整重跑。联测不代替各仓 CI、审阅或发布批准。

普通 PR 和默认分支的主仓原生 CI 直接同仓构建并验证三套 SDK 分发包，不再依赖旧外部测试锁。单独的 **SDK rollout → preview** 不代表正式依赖可用。

同仓文档 PR 在正文中声明相同的 `sdk-integration.id`，并附上主仓 PR 的完整 GitHub 链接。**Docs validation** 优先从开放的主仓 PR 或跟踪 issue 解析配套源码。主仓 PR 已合入时，沿链接核对联测组，继续使用尚未合入的插件提交。`resolve-sdk-sources.py` 核对文档 PR 编号和提交，从三仓快照中提取 `YOAO` 与 `YOAO-Plugins` 的确切提交来检查生成内容。未声明或没有匹配的根记录时对照默认分支。出现多个根记录、配对不符或解析中途提交变化时，先核对声明和最新提交再重新验证。此检查不改变正式依赖锁，也不替代跨仓联测。

### 合并前复核

在主仓 **SDK gate** 同时填写 `root` 与 `run`，只读复核 `dev` 上指定的联测、三仓原生检查和当前审阅。也可在主仓运行 `uv run --script scripts/ci/sdk_gate.py --root <主仓编号> --run <联测运行编号>`。只接受同一次完整尝试，不能用重跑部分作业或另一组合的绿灯补齐。已合并的仓要核对此次实际合入的推送检查，未参与的仓只冻结基线。

自动协调默认关闭。维护者完成[隔离配置](https://github.com/YOAO-Labs/YOAO/blob/dev/docs/ci/sdk-integration.md#sdk-合并前复核)后，受保护默认分支接收唤醒，回读三仓事实并更新 `SDK integration`。无关 PR 显示不适用，不启动候选构建。控制器识别历史四仓签名终态（`completed` 或 `retired`），对未知或仍活跃的旧记录直接阻断报错。任一成员推送或基线移动都会使整组旧结论失效；只有审阅或原生 CI 变化时复用同一组制品。不要删除声明、签名记录或改用 `new` 解除阻塞。

主仓 PR 的签名登记保存在协调 App 自动创建的 **SDK PR registrations** 索引 issue 中；跟踪 issue 的登记仍在原处。查找登记时按原 PR 编号匹配。手动复核或关联发布的 `root` 始终填原 PR 或跟踪 issue 编号，不能填共享索引编号。

主仓 `sdk-gate` 环境也需要 Notify App 的专用密钥。自动联测和正式回归由该 App 派发，完成后触发 **SDK gate** 复核。如果运行已完成但检查一直等待，先查 `dev` 上对应的 `workflow_run` 记录；必要时在 **SDK gate** 留空 `root` 和 `run` 手动对账，不要创建新登记。

有合并冲突时，GitHub 不运行 `pull_request` 工作流。此时编辑或重新打开 PR 不一定立即触发复核。启用自动协调后，主仓每半小时对账一次；如需立即复核，下游仓维护者可在本仓 **Actions → SDK notification → Run workflow** 选择受保护的 `main`，无需参数或主仓写权限。通知只请求主仓重新读取当前状态，不能消除合并冲突或替代审阅。

文档同步保持单一并发组 `docs-sync`（`cancel-in-progress: false`）：自动同步读取 `YOAO/dev` 与 `YOAO-Plugins/main` 最新提交，手动触发则固定到解析出的提交 SHA。`scripts/sync-generated-docs.sh` 在生成前先刷新 `origin/main`，无差异时不创建 PR；同一基线与生成内容复用已有机器人 PR。快进前复核 `main`、PR head、两源 SHA、`Docs validation` 回执和 `yoao-sdk-gate` 的 `SDK integration`。若验证期间 `main` 推进或快进被拒，脚本会在最新 `origin/main` 上重新生成并重新验证新提交，不复用旧绿灯也不强推，仅关闭已确认被替代的机器人 PR；超出重试上限或检查失败时保留失败证据并停止，不要绕过门禁直推。

同步机器人快进 `main` 不会触发普通推送检查，因此脚本快进后会触发 `docs-synced` 事件并等待校验其 `Docs validation` 回执（按默认分支校验，不沿用手动指定的源码引用）。核对最新文档基线时，只有机器人同步提交可用这份结果；普通 PR 合入仍要核对推送检查。部署成功、合入前的验证或旧提交上的结果都不能代替它。

先确认所有仓原生检查和当前 head 的审阅都通过。`YOAO` 作为唯一提供方满足审阅、原生检查和双轨后即可合入，消费者须等正式锁及对应回归就绪。检查不执行合并、发布或改锁，也不能代替受保护分支规则。

### 发布入口

在 `YOAO` 仓选择 **Actions → SDK rollout → Run workflow**。工作流读取主仓三个 SDK 源码中的版本，不修改平台应用版本。正式发布前应已合并主仓 SDK 的版本变更，且插件 SDK 两个 inference extra 声明的 `yoao-sdk[protocol]` 完整范围包含目标 `yoao-sdk` 版本。Python 与 npm 的插件 SDK 版本必须对应。

| 模式 | 使用场景 | 写入范围 |
| --- | --- | --- |
| `preview`（默认） | 联调尚未发布的版本。主仓选择要验证的分支，`plugins_sha` 可选指定 `YOAO-Plugins` 的完整提交 SHA，留空使用其 `main`。 | 仅上传联测制品，不发布，不提交临时锁。 |
| `publish` | 从受保护 `dev` 依次在 `YOAO` 内调度 `sdk-publish.yml`（`yoao-sdk`）并等待 PyPI 索引可见，再调度 `plugin-publish.yml`（`yoao-plugin-sdk` 与 `@yoao/plugin-sdk`）。只接受正式版。 | 通过 `YOAO` 的 OIDC 流程发布 SDK 包，并仅面向 `YOAO-Plugins` 创建依赖升级 PR。 |
| `refresh` | 正式制品已存在，只补做校验或生成 `YOAO-Plugins` 依赖 PR。 | 不发包，仅在 `YOAO-Plugins` 有变化时开 PR。 |

### 关联已登记的联测组

启用自动协调后，在受保护 `dev` 运行 `publish` 或 `refresh` 时填 `root`（主仓 PR 或跟踪 issue 编号）。不要再填任何 SHA 覆盖。独立发版才留空 `root`；独立运行不会让联测组结束。

1. 等主仓 `YOAO` 按审批合入并通过推送检查，完成新基线双轨联测。查看 **Freeze SDK handoff**：三仓生产基线、版本、按制品名绑定的三份源码树摘要、候选摘要和运行编号须与当前登记一致。仍开放的插件、文档 PR 单独列出，不进入发布源码。
2. 分别审批 **Verify SDK releases** 和 **Propose updates**。每个发布器运行前及生成 PR 前都会复核登记和审阅。遇到漂移，等新联测通过后再审批。候选包与正式包各记摘要，不要求两次构建的字节相同。
3. 检查 `sdk-delivery-<attempt>`。核对 `YOAO-Plugins` 的基线、锁文件摘要和关联 PR，或 `already_current`。更新 PR 属于原组，不要再声明一组。先审阅并合并依赖 PR，再让仍开放的消费者在正式锁上通过回归。不要合并未审批的变更，关闭 PR 不能代替合并。

推理插件同时升版时，先原样合入正式依赖，再将该基线同步到登记的插件 PR。项目和 `uv.lock` 中本地包的版本必须同步升高，重新生成目录和锁摘要。除自身版本外，项目和锁必须与获批文件逐字节一致；不能顺带修改外部依赖或子模块引用。

**SDK regression** 按阶段复核依赖 PR、消费者提交和最后三仓默认分支，用 PyPI 和 npm 正式制品运行契约、插件启动、目录和文档检查。没有文件变化也要核对目标分支并回归。只有所有关联 PR 已合入、正式制品摘要一致、最新推送检查和回归均通过，根记录才显示 `completed` 并停止候选调度。查证时从根记录进入对应运行和尝试，不要用最新一次成功替代。

### 首次配置

1. 在 PyPI 为 `yoao-sdk` 配置 `YOAO-Labs/YOAO` 的 `sdk-publish.yml` Trusted Publisher 与 `pypi` 环境，为 `yoao-plugin-sdk` 配置 `YOAO-Labs/YOAO` 的 `plugin-publish.yml` 与 `pypi` 环境；在 npm 为 `@yoao/plugin-sdk` 配置 `YOAO-Labs/YOAO` 的 `plugin-publish.yml` 与 `npm` 环境。保留发布审批与受保护 `plugin-sdk-v*` 标签策略。
2. 将专用 GitHub App 安装到 `YOAO` 与 `YOAO-Plugins`。工作流分开签发最小范围令牌：发包调度仅授予 `YOAO` 的 Actions 写权限，依赖提 PR 仅授予 `YOAO-Plugins` 的 Contents 与 Pull requests 写权限，不向构建或依赖解析步骤提供写令牌。
3. 在 `YOAO` 创建 `sdk-rollout` 环境，限制为 `dev` 并设置审批人。把 App ID 存为环境变量 `SDK_AUTOMATION_APP_ID`，私钥存为环境密钥 `SDK_AUTOMATION_PRIVATE_KEY`。不要复用文档同步令牌。`preview` 无需这些凭据。
4. 关联发布还需配置门禁。为审批后的复核配置独立只读 App，安装在 `YOAO`、`YOAO-Plugins`、`YOAO-Docs` 三仓，只读 Contents、Actions、Checks、Issues、Pull requests 和 Administration。在 `sdk-rollout` 环境设置 `SDK_ROLLOUT_READER_APP_ID` 与密钥 `SDK_ROLLOUT_READER_PRIVATE_KEY`。不要把协调器签名密钥放进生产环境。

### 验收和重跑

先运行 `preview`。工作流从 `YOAO` 构建两个 Python wheel、平台 sdist 和 npm 包，下载 Python 运行依赖，用空缓存、禁用索引的离线安装核对两个 SDK 的兼容性，再用临时依赖源检查 `YOAO-Plugins` 锁和插件目录。这一步不替代完整插件的 GPU 或权重验收。开发时可在主仓同一检出中用 `uv pip install --no-deps -e ./packages/plugin-sdk-python`，不要把本地路径写入正式锁。

确认发布时选受保护 `dev` 和 `publish`，不要绕过关联审批直接推标签。工作流核对正式标签、GitHub Release 校验和、PyPI wheel 和 npm 制品后，使用正式源重新生成依赖。审查 `YOAO-Plugins` 的插件锁、哈希清单、目录摘要以及训练器清单和 Dockerfile 标签（仅作为用户自构建输入，不发布容器镜像）。PR 仍须通过 CI 并由维护者合并。

- 若只有下游刷新失败，选择 `refresh`。同一组版本和相同内容复用已有分支和 PR，不覆盖维护者的修改。
- 关联运行失败时，按原编号完整重跑对应验证。依赖刷新失败但制品已齐全时，用同一个 `root` 执行 `refresh`；尚未合并的 PR 必须保留并重新核验。正式回归失败只重跑回归，不重新发布。
- 复用版本必须证明正式标签（`sdk-v*` 或 `plugin-sdk-v*`）是当前 `YOAO/dev` 基线或其祖先，且已发布源码没有变化。历史 `sdk-v*` 标签中已删除的旧 `plugin-tests` 测试组与 `uv.lock` 差异被识别为非源码变更，但任何发布源码改动均会被拒绝。仅独立运行可填写 `released_sdk_sha` 或 `released_plugin_sha` 指定原 `YOAO` 标签提交，不能借此绕过源码校验。
- 若包只发布了一部分、标签不匹配或校验失败，先核对主仓对应发布工作流（`sdk-publish.yml` 或 `plugin-publish.yml`）的运行记录和制品。不要重写标签或重复上传同版本。恢复缺失的发布作业后再执行 `refresh`。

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
3. 同步版本源、lock、OpenAPI 与 SDK 目录（推荐使用 `python3 scripts/ops/prepare-release.py <version>`）：
   ```bash
   python3 scripts/ops/prepare-release.py <version>
   python3 scripts/ops/prepare-release.py <version> --check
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
