---
title: 官方主题插件
description: YOAO-Plugins 维护的 4 款明暗双模声明式主题插件（GitHub、Gruvbox、Catppuccin、Nord）与安全边界
audience: [annotator, reviewer, project_admin, super_admin, dev]
type: reference
status: stable
last_reviewed: 2026-12-15
---

# 官方主题插件

[YOAO-Plugins](https://github.com/YOAO-Labs/YOAO-Plugins) 在 `plugins/theme/` 下维护 4 款遵循 `yoao-theme/v1` 协议的官方明暗双模声明式主题。所有官方主题均为纯 JSON 令牌覆写包（`manifest.json` + `tokens.json` + 图标资源），不含可执行脚本或服务端进程，在明暗双模下均通过 WCAG 2.2 AA 对比度校验。

## 主题清单

| `plugin_id` | 主题名称 | 目录 | 亮色预览主色 | 暗色预览主色 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `yoao.theme.github` | GitHub Primer (`1.0.0`) | `plugins/theme/github` | `#0969da` | `#58a6ff` | 经典 GitHub Primer 明暗双色界面令牌 |
| `yoao.theme.gruvbox` | Gruvbox Retro (`1.0.0`) | `plugins/theme/gruvbox` | `#b57614` | `#fabd2f` | 暖复古低眩光亮暗双色界面令牌 |
| `yoao.theme.catppuccin` | Catppuccin (`1.0.0`) | `plugins/theme/catppuccin` | `#8839ef` | `#cba6f7` | Catppuccin Latte（亮色）与 Mocha（暗色）柔和粉彩双模 |
| `yoao.theme.nord` | Nord Arctic (`1.0.0`) | `plugins/theme/nord` | `#5e81ac` | `#88c0d0` | Nord Snow Storm（亮色）与 Polar Night（暗色）极地蓝灰双模 |

### GitHub Primer {#github}

`yoao.theme.github` 提供 GitHub Primer Light（背景 `#ffffff`、卡片 `#f6f8fa`、主色 `#0969da`）与 Dark（背景 `#0d1117`、卡片 `#161b22`、主色 `#1f6feb`、焦点环 `#58a6ff`），自动跟随系统或平台外观切换。

### Gruvbox Retro {#gruvbox}

`yoao.theme.gruvbox` 提供暖纸亮色（背景 `#fbf1c7`、卡片 `#f2e5bc`、主色 `#9d0006`、焦点环 `#b57614`）与低蓝光暗色（背景 `#1d2021`、卡片 `#282828`、主色 `#d79921`、焦点环 `#fabd2f`），适合长时间标注与审阅。

### Catppuccin {#catppuccin}

`yoao.theme.catppuccin` 提供 Catppuccin Latte（背景 `#eff1f5`、卡片 `#ffffff`、主色 `#722ed1`、焦点环 `#8839ef`）与 Mocha（背景 `#181825`、卡片 `#1e1e2e`、主色与焦点环 `#cba6f7`），以 Mauve 紫调搭配中性面板。

### Nord Arctic {#nord}

`yoao.theme.nord` 提供 Nord Snow Storm（背景 `#eceff4`、卡片 `#f8fafc`、主色 `#4c6b94`、焦点环 `#5e81ac`）与 Polar Night（背景 `#242933`、卡片 `#2e3440`、主色与焦点环 `#88c0d0`）。

## 启用方式与安全边界

- **账号级即开即用**：任意登录角色均可在插件市场直接开启或关闭官方主题，无需管理员审批，启用状态随账号偏好跨设备同步，停用后无损回退至默认主题。
- **远端同步与 URL 导入**：管理员可通过插件市场「更新」同步 `YOAO-Plugins` 最新目录，成员也可在插件市场通过仓库子目录 URL（如 `https://github.com/YOAO-Labs/YOAO-Plugins/tree/main/plugins/theme/github`）预检并导入。
- **不污染画布语义色**：主题通过全局宿主 `<ActiveThemePluginHost />` 注入白名单内的 `--sc-*` 语义界面变量，不改变图像、视频与 3D 点云的标注类别色与画布数据渲染。

## 相关页面

- [官方插件目录](../)
- [通知渠道、格式与主题规范](../../protocols/notification-format-theme#声明式主题规范)
- [Plugin-SDK（JavaScript / TypeScript）](../../sdk/javascript)
