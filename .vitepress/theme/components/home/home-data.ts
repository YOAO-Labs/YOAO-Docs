import generatedStats from "../../generated/home-stats.generated.json";

export type HomeSectionId = "intro" | "capabilities" | "terminal" | "architecture" | "docs";
export type ModalityId = "image" | "video" | "lidar";
export type ChapterId = "workbench" | "review" | "learning";

export const HOME_STATS = generatedStats;

export const HOME_SECTION_IDS: readonly HomeSectionId[] = [
  "intro",
  "capabilities",
  "terminal",
  "architecture",
  "docs",
];

export interface CapabilityChapter {
  readonly id: ChapterId;
  readonly index: "01" | "02" | "03";
  readonly shortLabel: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly summary: string;
  readonly detail: string;
  readonly docLabel: string;
  readonly href: string;
}

export const CAPABILITY_CHAPTERS: readonly CapabilityChapter[] = [
  {
    id: "workbench",
    index: "01",
    shortLabel: "工作台",
    eyebrow: "MULTIMODAL WORKBENCH",
    title: "一套工作台覆盖图像、视频与点云",
    summary:
      "在统一键盘与面板布局中完成矩形框、旋转框、多边形、Raster Mask、跨帧轨迹与 3D 立方体标注。",
    detail: "超大图通过金字塔切片渐进加载，无需 WebGPU；编辑草稿与离线队列按账号和任务隔离。",
    docLabel: "查看工作台指南",
    href: "/user-guide/workbench/",
  },
  {
    id: "review",
    index: "02",
    shortLabel: "AI 审阅",
    eyebrow: "AI-ASSISTED REVIEW",
    title: "模型产出候选，人工用键盘逐项裁决",
    summary:
      "SAM 交互分割、RapidOCR 与二次推理结果全部进入待审队列，按 Tab 切换、A 采纳、D 驳回并自动前进。",
    detail: "预标候选与正式标注保持边界分离，模型来源与属性溯源完整保留至审核与导出阶段。",
    docLabel: "查看候选审阅流转",
    href: "/user-guide/ai/",
  },
  {
    id: "learning",
    index: "03",
    shortLabel: "在线学习",
    eyebrow: "ONLINE LEARNING",
    title: "冻结核验数据，训练权重直接回流预标",
    summary:
      "仅将人工确认并审核通过的标注按 SHA-256 冻结为训练版本，拉起断网非 root 容器执行训练与逐样本评估。",
    detail: "支持 Ultralytics 与 LibreYOLO 训练器插件，达标候选经显式审批后切换为项目默认预标模型。",
    docLabel: "查看在线学习流程",
    href: "/user-guide/online-learning/",
  },
];

export interface TerminalLine {
  readonly kind: "command" | "output" | "success" | "code" | "comment";
  readonly text: string;
}

export interface TerminalTab {
  readonly id: "cli" | "python";
  readonly label: string;
  readonly filename: string;
  readonly lines: readonly TerminalLine[];
  readonly rawCopy: string;
}

export const TERMINAL_TABS: readonly TerminalTab[] = [
  {
    id: "cli",
    label: "yoao CLI",
    filename: "terminal · yoao-sdk[cli]",
    lines: [
      { kind: "comment", text: "# 1. 登录并校验凭据（全部命令支持 --json 契约）" },
      { kind: "command", text: "yoao login --url http://localhost:8000 --api-key ak_live_***" },
      { kind: "success", text: "verified yoao-cli@0.25.0 -> platform target 0.25" },
      { kind: "comment", text: "# 2. 创建数据集、关联项目并触发导出" },
      { kind: "command", text: "yoao datasets create --name road-scene-v1" },
      { kind: "output", text: "dataset_id  ds_01j9f8a4k2m7" },
      { kind: "command", text: "yoao datasets upload ds_01j9f8a4k2m7 ./frames --zip" },
      { kind: "success", text: "uploaded 1,240 frames (sha256 verified)" },
      { kind: "command", text: "yoao projects create --name lane-det --type image" },
      { kind: "command", text: "yoao datasets link ds_01j9f8a4k2m7 prj_01j9f8c0q9" },
      { kind: "command", text: "yoao export project prj_01j9f8c0q9 --target native_json --out ./export.zip" },
      { kind: "success", text: "exported 1,240 tasks -> ./export.zip (18.4 MB)" },
    ],
    rawCopy: `yoao login --url http://localhost:8000 --api-key ak_...
yoao datasets create --name road-scene-v1
yoao datasets upload <dataset-id> ./frames --zip
yoao projects create --name lane-det --type image
yoao datasets link <dataset-id> <project-id>
yoao export project <project-id> --target native_json --out ./export.zip`,
  },
  {
    id: "python",
    label: "Python SDK",
    filename: "pipeline.py · yoao-sdk",
    lines: [
      { kind: "code", text: "from yoao import Client" },
      { kind: "code", text: "" },
      { kind: "code", text: 'with Client(base_url="http://localhost:8000", api_key="ak_...") as client:' },
      { kind: "comment", text: "    # 1. 创建数据集并上传原件" },
      { kind: "code", text: '    dataset = client.datasets.create(name="road-scene-v1", data_type="image")' },
      { kind: "code", text: '    client.datasets.upload_files(dataset.id, ["./frames/001.jpg", "./frames/002.jpg"])' },
      { kind: "comment", text: "    # 2. 创建项目并等待异步建任务完成" },
      { kind: "code", text: '    project = client.projects.create(name="lane-det", data_type="image")' },
      { kind: "code", text: "    link = client.datasets.link_project(dataset.id, project.id)" },
      { kind: "code", text: "    if link.async_job_id is not None:" },
      { kind: "code", text: "        client.jobs.wait(link.async_job_id)" },
      { kind: "comment", text: "    # 3. 触发异步导出并下载结果包" },
      { kind: "code", text: '    job_id = client.exports.create(project.id, targets=["native_json"])' },
      { kind: "code", text: "    job = client.exports.wait(job_id, timeout=600)" },
      { kind: "code", text: '    client.exports.download(job, "./export.zip")' },
    ],
    rawCopy: `from yoao import Client

with Client(base_url="http://localhost:8000", api_key="ak_...") as client:
    dataset = client.datasets.create(name="road-scene-v1", data_type="image")
    client.datasets.upload_files(dataset.id, ["./frames/001.jpg", "./frames/002.jpg"])
    project = client.projects.create(name="lane-det", data_type="image")
    link = client.datasets.link_project(dataset.id, project.id)
    if link.async_job_id is not None:
        client.jobs.wait(link.async_job_id)
    job_id = client.exports.create(project.id, targets=["native_json"])
    job = client.exports.wait(job_id, timeout=600)
    client.exports.download(job, "./export.zip")`,
  },
];

export interface ProtocolRow {
  readonly id: "inference" | "trainer" | "notification_channel" | "format_adapter" | "theme";
  readonly name: string;
  readonly protocol: string;
  readonly runtime: string;
  readonly official: string;
  readonly examples: string;
  readonly href: string;
}

export const PROTOCOL_ROWS: readonly ProtocolRow[] = [
  {
    id: "inference",
    name: "推理服务",
    protocol: "yoao-inference/v2",
    runtime: "container / direct HTTP",
    official: `${HOME_STATS.officialPlugins.inference} 官方插件`,
    examples: "YOLO · Grounded-SAM2 · SAM3 · LibreYOLO · RapidOCR · ONNXTools",
    href: "/plugins/protocols/inference-v2",
  },
  {
    id: "trainer",
    name: "训练器",
    protocol: "yoao-trainer/v1",
    runtime: "断网非 root 容器",
    official: `${HOME_STATS.officialPlugins.trainer} 官方插件`,
    examples: "Ultralytics YOLO Trainer · LibreYOLO Trainer",
    href: "/plugins/protocols/trainer-v1",
  },
  {
    id: "notification_channel",
    name: "通知渠道",
    protocol: "yoao-notification-channel/v1",
    runtime: "Bearer 独立 HTTP",
    official: `${HOME_STATS.officialPlugins.notificationChannel} 官方插件`,
    examples: "飞书私信 · 钉钉企业通知 · 企业微信应用通知",
    href: "/plugins/protocols/notification-format-theme",
  },
  {
    id: "format_adapter",
    name: "格式适配",
    protocol: "yoao-format-adapter/v1",
    runtime: "无外部出站 HTTP",
    official: `${HOME_STATS.officialPlugins.formatAdapter} 官方插件`,
    examples: "LabelMe JSON 导入与导出",
    href: "/plugins/protocols/notification-format-theme",
  },
  {
    id: "theme",
    name: "声明式主题",
    protocol: "yoao-theme/v1",
    runtime: "静态语义 CSS JSON",
    official: `${HOME_STATS.officialPlugins.theme} 官方插件`,
    examples: "GitHub · Gruvbox · Catppuccin · Nord（双模 --sc-* 变量包）",
    href: "/plugins/official/theme/",
  },
];

export interface RepoBoundary {
  readonly name: string;
  readonly role: string;
  readonly detail: string;
  readonly href: string;
}

export const REPO_BOUNDARIES: readonly RepoBoundary[] = [
  {
    name: "YOAO",
    role: "平台本体",
    detail: "FastAPI 后端、React 工作台、存储治理与受控调度器",
    href: "/dev/",
  },
  {
    name: "YOAO-Plugins",
    role: "官方插件",
    detail: `${HOME_STATS.officialPlugins.total} 个官方插件、预训练清单与镜像摘要锁`,
    href: "/plugins/official/",
  },
  {
    name: "Plugin-SDK",
    role: "开发套件",
    detail: "Python 与 JS/TS 双端 SDK、脚手架及清单校验工具",
    href: "/plugins/sdk/",
  },
];

export interface DocPillar {
  readonly index: string;
  readonly title: string;
  readonly summary: string;
  readonly href: string;
}

export const DOC_PILLARS: readonly DocPillar[] = [
  {
    index: "01",
    title: "使用指南",
    summary: "标注工作台、快捷键、AI 候选审阅、质检流转与在线学习操作手册。",
    href: "/user-guide/",
  },
  {
    index: "02",
    title: "插件生态",
    summary: `${HOME_STATS.officialPlugins.total} 个官方插件目录、容器安装与资格验收、${HOME_STATS.extensionPoints} 大扩展协议规范。`,
    href: "/plugins/",
  },
  {
    index: "03",
    title: "API 与 SDK",
    summary: `${HOME_STATS.apiRoutes} 个 FastAPI 路由快照、yoao CLI、Python SDK、TUI 与事件流。`,
    href: "/api/",
  },
  {
    index: "04",
    title: "核心开发",
    summary: "仓库架构、前后端工程约定、测试策略与发版流程。",
    href: "/dev/",
  },
  {
    index: "05",
    title: "部署运维",
    summary: "Docker Compose 生产部署、局域网隔离、存储迁移与故障 Runbook。",
    href: "/ops/",
  },
  {
    index: "06",
    title: "更新日志",
    summary: "按版本追踪平台能力演进、破坏性变更与升级检查项。",
    href: "/changelog/",
  },
];
