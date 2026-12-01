# YOAO Docs 首页质量改造历史记录

> 本文件归档早期六段式首页改造（`PR-01`–`PR-06`）的落地基线与验收口径。现行五段式单色首页规范（`HomeHero` / `HomeCapabilities` / `HomeTerminal` / `HomeArchitecture` / `HomeDocs`）已收口至根目录 [`DESIGN.md`](../DESIGN.md)，日常验收以 `scripts/check-home-quality.mjs` 与 `scripts/check-reading-layout.mjs` 为准。

## 已落地基础设施（沿用至今）

| PR 阶段 | 保留的核心基础设施 | 说明 |
| --- | --- | --- |
| `PR-01` 基础层 | `scripts/generate-home-stats.mjs`、`.vitepress/theme/generated/home-stats.generated.json`、`scripts/check-home-quality.mjs` | 构建期从路由索引、插件清单与 `llms.txt` 生成统计并纳入 `pnpm check:codegen`；`check-home-quality.mjs` 驱动 `agent-browser` 验收 `1440×960` / `768×960` / `390×844` 明暗主题零报错、零横向溢出 |
| `PR-02`–`PR-06` | 多模态交互演示、全生态文档入口、无硬编码颜色门禁（`pnpm check:tokens`）与孤儿资源门禁（`check-orphan-images.mjs --strict`） | 原六段式组件后续重构为 [`DESIGN.md`](../DESIGN.md) 中的五段式单色架构，保留了相同的构建期数据契约与性能/布局门禁 |

## 历史主干基线参考（`1440×960`）

| 指标 | 改造前主干基线 | 验收门禁参考 |
| --- | --- | --- |
| `index.html` / `app.*.js` / `style.*.css` | `119.8 KB` / `1.20 MB` / `198.4 KB` | 控制包体增量，严禁引入外部字体或重型运行期高亮库 |
| 首屏网络传输 / 媒体传输 | `1.07 MB`（60 req）/ `58.7 KB`（1 poster） | 首屏不得预拉任何 `.mp4`/`.webm` |
| DOM 节点 / 水平溢出 | `664` nodes / `false`（桌面与移动） | 三断点明暗主题零水平溢出 |

## 现行验收命令

```bash
pnpm check:tokens
pnpm check:all
pnpm build
node scripts/check-home-quality.mjs http://127.0.0.1:4188/ --check-scroll --json
```
