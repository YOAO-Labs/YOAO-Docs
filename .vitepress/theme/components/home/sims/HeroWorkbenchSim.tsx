import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { Check, Pause, Play, RotateCcw } from "lucide-react";
import type { ModalityId } from "../home-data";

interface ModalityMeta {
  readonly id: ModalityId;
  readonly label: string;
  readonly taskId: string;
  readonly meta: string;
}

const MODALITY_META: Record<ModalityId, ModalityMeta> = {
  image: {
    id: "image",
    label: "图像分割",
    taskId: "IMG-0418",
    meta: "SAM3 · 2048×1366 · Pyramid L2",
  },
  video: {
    id: "video",
    label: "视频追踪",
    taskId: "VID-0109",
    meta: "24 fps · 120 帧 · 跨帧轨迹插值",
  },
  lidar: {
    id: "lidar",
    label: "3D 点云",
    taskId: "PCD-0074",
    meta: "64 线激光雷达 · 3 路相机外参同步",
  },
};

const MODALITY_ORDER: readonly ModalityId[] = ["image", "video", "lidar"];

const TOOLS = [
  { key: "V", name: "选择" },
  { key: "B", name: "矩形" },
  { key: "P", name: "多边形" },
  { key: "M", name: "掩码" },
  { key: "S", name: "SAM" },
] as const;

const VIDEO_TIMELINE_LABELS = [
  "F012 关键帧",
  "F047 插值",
  "F082 纠错",
  "F117 传播",
] as const;

const LIDAR_POINTS: readonly (readonly [number, number])[] = [
  [-84, -46],
  [-68, -42],
  [-56, -34],
  [-48, -28],
  [76, -54],
  [88, -46],
  [96, -28],
  [84, 44],
  [68, 54],
  [-92, 62],
  [-74, 68],
  [-22, -98],
  [16, -106],
  [36, -96],
  [-114, -18],
  [122, 10],
];

export interface HeroWorkbenchSimProps {
  interactive?: boolean;
}

export function HeroWorkbenchSim({ interactive = true }: HeroWorkbenchSimProps) {
  const reduced = Boolean(useReducedMotion());
  const [modality, setModality] = useState<ModalityId>("image");
  const [playing, setPlaying] = useState(!reduced);
  const [step, setStep] = useState(0);

  const isPlaying = playing && !reduced;

  useEffect(() => {
    setStep(0);
  }, [modality]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setStep((prev) => (prev + 1) % 4);
    }, 2400);
    return () => window.clearInterval(timer);
  }, [isPlaying, modality]);

  const activeMeta = MODALITY_META[modality];

  const handleManualStep = (next: number) => {
    setPlaying(false);
    setStep(next);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-workbench-sim
        className="yoao-home-stage overflow-hidden w-full aspect-[16/9] min-h-[420px] flex flex-col"
      >
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 shrink-0"
          style={{ borderBottom: "1px solid var(--yoao-home-hairline)" }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: "var(--yoao-home-hairline-strong)" }}
              />
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: "var(--yoao-home-hairline-strong)" }}
              />
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: "var(--yoao-home-hairline-strong)" }}
              />
            </div>
            <span
              className="yoao-home-mono text-[11px] truncate"
              style={{ color: "var(--yoao-home-ink-3)" }}
            >
              {activeMeta.taskId} · {activeMeta.meta}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="工作台模态切换"
              className="inline-flex items-center p-0.5 rounded-md"
              style={{
                backgroundColor: "var(--yoao-home-elevated)",
                boxShadow: "var(--yoao-home-ghost-ring)",
              }}
            >
              {MODALITY_ORDER.map((id) => {
                const item = MODALITY_META[id];
                const active = id === modality;
                return (
                  <button
                    key={id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setModality(id)}
                    className="relative px-3 py-1 text-[12px] rounded-[5px] cursor-pointer transition-colors"
                    style={{
                      color: active ? "var(--yoao-home-ink-1)" : "var(--yoao-home-ink-3)",
                      fontWeight: active ? 500 : 400,
                    }}
                  >
                    {active && (
                      <motion.span
                        layoutId="hero-modality-pill"
                        transition={{ type: "spring", stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-[5px]"
                        style={{
                          backgroundColor: "var(--yoao-home-surface)",
                          boxShadow: "var(--yoao-home-ghost-ring)",
                        }}
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={isPlaying ? "暂停脚本演示" : "播放脚本演示"}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md cursor-pointer transition-colors"
              style={{
                boxShadow: "var(--yoao-home-ghost-ring)",
                color: "var(--yoao-home-ink-2)",
              }}
            >
              {isPlaying ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <button
              type="button"
              onClick={() => setStep(0)}
              aria-label="重置演示步骤"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md cursor-pointer transition-colors"
              style={{
                boxShadow: "var(--yoao-home-ghost-ring)",
                color: "var(--yoao-home-ink-3)",
              }}
            >
              <RotateCcw size={12} />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-[46px_minmax(0,1fr)] md:grid-cols-[52px_minmax(0,1fr)_276px]">
          <div
            className="flex flex-col items-center gap-2 py-3.5"
            style={{
              borderRight: "1px solid var(--yoao-home-hairline)",
              backgroundColor: "var(--yoao-home-canvas)",
            }}
          >
            {TOOLS.map((tool) => {
              const highlighted =
                (modality === "image" && (step <= 1 ? tool.key === "S" : tool.key === "V")) ||
                (modality === "video" && tool.key === "B") ||
                (modality === "lidar" && tool.key === "V");
              return (
                <button
                  key={tool.key}
                  type="button"
                  title={tool.name}
                  onClick={() =>
                    handleManualStep(tool.key === "S" ? 1 : tool.key === "V" ? 2 : 3)
                  }
                  className="flex h-8 w-8 items-center justify-center rounded-[5px] yoao-home-mono text-[11px] cursor-pointer transition-colors"
                  style={{
                    backgroundColor: highlighted
                      ? "var(--yoao-home-inverted-bg)"
                      : "transparent",
                    color: highlighted
                      ? "var(--yoao-home-inverted-fg)"
                      : "var(--yoao-home-ink-3)",
                  }}
                >
                  {tool.key}
                </button>
              );
            })}
          </div>

          <div
            className="relative flex flex-col justify-between overflow-hidden p-4 md:p-5 min-h-0 min-w-0"
            style={{ backgroundColor: "var(--yoao-home-canvas)" }}
          >
            <AnimatePresence mode="wait">
              {modality === "image" && (
                <ImageCanvasSim key="image" step={step} onSelectStep={handleManualStep} />
              )}
              {modality === "video" && (
                <VideoCanvasSim key="video" step={step} onSelectStep={handleManualStep} />
              )}
              {modality === "lidar" && (
                <LidarCanvasSim key="lidar" step={step} onSelectStep={handleManualStep} />
              )}
            </AnimatePresence>
          </div>

          <div
            className="hidden md:flex flex-col justify-between p-4 min-h-0"
            style={{
              borderLeft: "1px solid var(--yoao-home-hairline)",
              backgroundColor: "var(--yoao-home-surface)",
            }}
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="yoao-home-eyebrow">OBJECTS</span>
                <span
                  className="yoao-home-mono text-[11px]"
                  style={{ color: "var(--yoao-home-ink-4)" }}
                >
                  {interactive ? "CLICKABLE" : "PREVIEW"}
                </span>
              </div>

              {modality === "image" && (
                <div className="space-y-1.5">
                  <ObjectRow
                    label="vehicle_sedan"
                    source={step >= 2 ? "人工已确认" : "SAM3 · 0.96"}
                    confirmed={step >= 2}
                    active={step <= 2}
                    onClick={() => handleManualStep(step >= 2 ? 1 : 2)}
                  />
                  <ObjectRow
                    label="traffic_sign"
                    source={step >= 3 ? "人工已确认" : "待审候选 · 0.91"}
                    confirmed={step >= 3}
                    active={step === 3}
                    onClick={() => handleManualStep(3)}
                  />
                  <ObjectRow
                    label="road_curb"
                    source="多边形 · 14 点"
                    confirmed
                    active={false}
                    onClick={() => handleManualStep(0)}
                  />
                </div>
              )}

              {modality === "video" && (
                <div className="space-y-1.5">
                  <ObjectRow
                    label="TRK-01 · vehicle"
                    source={`帧 ${String(step * 35 + 12).padStart(3, "0")} / 120`}
                    confirmed
                    active
                    onClick={() => handleManualStep((step + 1) % 4)}
                  />
                  <ObjectRow
                    label="TRK-02 · cyclist"
                    source="跨帧自动插值"
                    confirmed={step >= 2}
                    active={false}
                    onClick={() => handleManualStep(2)}
                  />
                  <ObjectRow
                    label="关键帧修正点"
                    source="F012 · F047 · F082"
                    confirmed
                    active={false}
                    onClick={() => handleManualStep(3)}
                  />
                </div>
              )}

              {modality === "lidar" && (
                <div className="space-y-1.5">
                  <ObjectRow
                    label="BOX-3D · car"
                    source="4.6 × 1.9 × 1.5 m"
                    confirmed={step >= 2}
                    active
                    onClick={() => handleManualStep((step + 1) % 4)}
                  />
                  <ObjectRow
                    label="CAM_FRONT 投影"
                    source="外参误差 < 0.8 px"
                    confirmed
                    active={false}
                    onClick={() => handleManualStep(2)}
                  />
                  <ObjectRow
                    label="跨帧追踪"
                    source={`帧 ${step + 1} / 4 已对齐`}
                    confirmed={step >= 1}
                    active={false}
                    onClick={() => handleManualStep(3)}
                  />
                </div>
              )}
            </div>

            <div
              className="pt-3 space-y-2.5"
              style={{ borderTop: "1px solid var(--yoao-home-hairline)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleManualStep(2)}
                  className="yoao-home-btn-primary h-7! px-2.5! flex-1 text-[11px]! yoao-home-mono"
                >
                  A 采纳当前
                </button>
                <button
                  type="button"
                  onClick={() => handleManualStep((step + 1) % 4)}
                  className="yoao-home-btn-ghost h-7! px-2.5! flex-1 text-[11px]! yoao-home-mono"
                >
                  Tab 下一项
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span style={{ color: "var(--yoao-home-ink-3)" }}>演示驱动层</span>
                <span
                  className="yoao-home-mono"
                  style={{ color: "var(--yoao-home-ink-2)" }}
                >
                  React + Motion
                </span>
              </div>
            </div>
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 yoao-home-mono text-[11px] shrink-0"
          style={{
            borderTop: "1px solid var(--yoao-home-hairline)",
            backgroundColor: "var(--yoao-home-surface)",
            color: "var(--yoao-home-ink-3)",
          }}
        >
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: "var(--yoao-home-signal)" }}
            />
            <span>
              {interactive
                ? "已激活交互 · 可切换模态或点击对象"
                : "16:9 模拟工作台 · 向下滚动解除模糊"}
            </span>
          </div>
          <span>
            {modality === "image" &&
              (step === 0
                ? "步骤 1/4  落点触发 SAM3 轮廓预测"
                : step === 1
                  ? "步骤 2/4  生成高置信候选掩码 (0.96)"
                  : step === 2
                    ? "步骤 3/4  按 A 采纳并写入正式标注"
                    : "步骤 4/4  焦点自动前进至下一候选")}
            {modality === "video" &&
              `时间轴帧 ${String(step * 35 + 12).padStart(3, "0")} / 120 · 轨迹自动传播`}
            {modality === "lidar" &&
              `BEV + 透视投影同步 · yaw ${(-12.4 + step * 1.8).toFixed(1)}°`}
          </span>
        </div>
      </div>
    </MotionConfig>
  );
}

interface ObjectRowProps {
  label: string;
  source: string;
  confirmed: boolean;
  active: boolean;
  onClick: () => void;
}

function ObjectRow({ label, source, confirmed, active, onClick }: ObjectRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between rounded-[6px] px-2.5 py-2 text-left cursor-pointer transition-colors"
      style={{
        backgroundColor: active ? "var(--yoao-home-elevated)" : "transparent",
        boxShadow: active ? "var(--yoao-home-ghost-ring)" : "none",
      }}
    >
      <div className="min-w-0">
        <div
          className="yoao-home-mono text-[12px] truncate"
          style={{ color: "var(--yoao-home-ink-1)" }}
        >
          {label}
        </div>
        <div
          className="yoao-home-mono text-[11px]"
          style={{ color: "var(--yoao-home-ink-3)" }}
        >
          {source}
        </div>
      </div>
      {confirmed ? (
        <span
          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full"
          style={{
            backgroundColor: "var(--yoao-home-signal-soft)",
            color: "var(--yoao-home-signal)",
          }}
        >
          <Check size={10} strokeWidth={2.5} />
        </span>
      ) : (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: "var(--yoao-home-ink-4)" }}
        />
      )}
    </button>
  );
}

interface CanvasSimProps {
  step: number;
  onSelectStep: (idx: number) => void;
}

function ImageCanvasSim({ step, onSelectStep }: CanvasSimProps) {
  const accepted = step >= 2;
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="relative flex-1 min-h-0 flex flex-col justify-between gap-3"
    >
      <svg
        viewBox="0 0 800 420"
        preserveAspectRatio="xMidYMid meet"
        className="w-full flex-1 min-h-0"
        role="img"
        aria-label="图像交互分割演示画布"
      >
        <defs>
          <pattern id="yoao-dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="var(--yoao-home-grid-dot)" />
          </pattern>
        </defs>
        <rect width="800" height="420" fill="url(#yoao-dot-grid)" />

        <line
          x1="0"
          y1="285"
          x2="800"
          y2="285"
          stroke="var(--yoao-home-hairline)"
          strokeWidth="1"
        />
        <line
          x1="315"
          y1="285"
          x2="105"
          y2="420"
          stroke="var(--yoao-home-hairline)"
          strokeWidth="1"
        />
        <line
          x1="485"
          y1="285"
          x2="695"
          y2="420"
          stroke="var(--yoao-home-hairline)"
          strokeWidth="1"
        />

        <g onClick={() => onSelectStep(accepted ? 1 : 2)} style={{ cursor: "pointer" }}>
          <path
            d="M175 305 L198 242 L258 202 L428 202 L494 244 L535 260 L542 308 L496 308 A28 28 0 0 1 440 308 L276 308 A28 28 0 0 1 220 308 Z"
            fill="var(--yoao-home-canvas-fill)"
            stroke="var(--yoao-home-canvas-line)"
            strokeWidth="1.2"
          />

          <motion.path
            d="M172 306 L196 240 L256 198 L430 198 L496 242 L538 258 L545 310 L172 310 Z"
            fill={accepted ? "var(--yoao-home-signal-soft)" : "var(--yoao-home-subtle)"}
            stroke={accepted ? "var(--yoao-home-signal)" : "var(--yoao-home-ink-1)"}
            strokeWidth="1.6"
            strokeDasharray={accepted ? "none" : "5 3"}
            initial={{ pathLength: 0, opacity: 0.4 }}
            animate={{ pathLength: step >= 1 ? 1 : 0.16, opacity: 1 }}
            transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
          />

          <motion.rect
            x="166"
            y="192"
            width="384"
            height="122"
            rx="2"
            fill="none"
            stroke={accepted ? "var(--yoao-home-signal)" : "var(--yoao-home-ink-3)"}
            strokeWidth="1"
            initial={{ opacity: 0 }}
            animate={{ opacity: step >= 1 ? 1 : 0 }}
            transition={{ duration: 0.25 }}
          />

          <motion.g
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.28 }}
          >
            <circle
              cx="356"
              cy="252"
              r="12"
              fill="none"
              stroke="var(--yoao-home-ink-1)"
              strokeWidth="1"
              opacity="0.35"
            />
            <circle cx="356" cy="252" r="4" fill="var(--yoao-home-ink-1)" />
          </motion.g>
        </g>

        <g onClick={() => onSelectStep(3)} style={{ cursor: "pointer" }}>
          <rect
            x="604"
            y="116"
            width="74"
            height="74"
            rx="2"
            fill={step >= 3 ? "var(--yoao-home-signal-soft)" : "var(--yoao-home-canvas-fill)"}
            stroke={step >= 3 ? "var(--yoao-home-signal)" : "var(--yoao-home-canvas-line)"}
            strokeWidth={step >= 3 ? "1.6" : "1"}
            strokeDasharray={step >= 3 ? "none" : "3 3"}
          />
          <line
            x1="641"
            y1="190"
            x2="641"
            y2="285"
            stroke="var(--yoao-home-hairline-strong)"
            strokeWidth="1"
          />
        </g>

        <text
          x="170"
          y="182"
          fill="var(--yoao-home-ink-2)"
          fontSize="12"
          fontFamily="var(--docs-font-mono)"
        >
          {accepted ? "✓ vehicle_sedan · manual" : "SAM3 · vehicle_sedan · 0.96"}
        </text>
        <text
          x="604"
          y="106"
          fill="var(--yoao-home-ink-3)"
          fontSize="12"
          fontFamily="var(--docs-font-mono)"
        >
          {step >= 3 ? "✓ traffic_sign" : "candidate · 0.91"}
        </text>
      </svg>

      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] px-3 py-2 yoao-home-mono text-[11px] shrink-0"
        style={{
          backgroundColor: "var(--yoao-home-surface)",
          boxShadow: "var(--yoao-home-ghost-ring)",
        }}
      >
        <span style={{ color: "var(--yoao-home-ink-2)" }}>
          bbox [166, 192, 384, 122] · 点击画布目标可直接切换采纳态
        </span>
        <span
          style={{
            color: accepted ? "var(--yoao-home-signal)" : "var(--yoao-home-ink-3)",
          }}
        >
          {accepted ? "✓ 已采纳进入人工集合" : "按 A 采纳 / D 驳回"}
        </span>
      </div>
    </motion.div>
  );
}

function VideoCanvasSim({ step, onSelectStep }: CanvasSimProps) {
  const xPos = 120 + step * 124;
  const xPos2 = 560 - step * 48;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="flex-1 min-h-0 flex flex-col justify-between gap-3"
    >
      <svg
        viewBox="0 0 800 340"
        preserveAspectRatio="xMidYMid meet"
        className="w-full flex-1 min-h-0"
        role="img"
        aria-label="视频轨迹跨帧演示"
      >
        <defs>
          <pattern id="yoao-video-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="var(--yoao-home-grid-dot)" />
          </pattern>
        </defs>
        <rect width="800" height="340" fill="url(#yoao-video-grid)" />
        <line
          x1="0"
          y1="252"
          x2="800"
          y2="252"
          stroke="var(--yoao-home-hairline)"
          strokeWidth="1"
        />

        <path
          d="M190 202 Q390 186 565 202"
          fill="none"
          stroke="var(--yoao-home-hairline-strong)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />

        <motion.g
          animate={{ x: xPos }}
          transition={{ type: "spring", stiffness: 220, damping: 28 }}
        >
          <rect
            x="0"
            y="148"
            width="148"
            height="98"
            rx="2"
            fill="var(--yoao-home-canvas-fill)"
            stroke="var(--yoao-home-ink-1)"
            strokeWidth="1.5"
          />
          <text
            x="0"
            y="138"
            fill="var(--yoao-home-ink-1)"
            fontSize="12"
            fontFamily="var(--docs-font-mono)"
          >
            TRK-01 · vehicle
          </text>
        </motion.g>

        <motion.g
          animate={{ x: xPos2 }}
          transition={{ type: "spring", stiffness: 200, damping: 28 }}
        >
          <rect
            x="0"
            y="172"
            width="76"
            height="74"
            rx="2"
            fill="var(--yoao-home-signal-soft)"
            stroke="var(--yoao-home-signal)"
            strokeWidth="1.3"
          />
          <text
            x="0"
            y="162"
            fill="var(--yoao-home-signal)"
            fontSize="12"
            fontFamily="var(--docs-font-mono)"
          >
            TRK-02
          </text>
        </motion.g>
      </svg>

      <div
        className="rounded-[6px] p-2.5 space-y-2 shrink-0"
        style={{
          backgroundColor: "var(--yoao-home-surface)",
          boxShadow: "var(--yoao-home-ghost-ring)",
        }}
      >
        <div className="flex items-center justify-between yoao-home-mono text-[11px]">
          <span style={{ color: "var(--yoao-home-ink-3)" }}>TIMELINE · 点击切换关键帧</span>
          <span style={{ color: "var(--yoao-home-ink-1)" }}>
            F{String(step * 35 + 12).padStart(3, "0")} / 120
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {VIDEO_TIMELINE_LABELS.map((label, idx) => (
            <button
              key={label}
              type="button"
              onClick={() => onSelectStep(idx)}
              className="rounded-[4px] px-2.5 py-1.5 yoao-home-mono text-[11px] text-left cursor-pointer transition-colors"
              style={{
                backgroundColor:
                  step === idx ? "var(--yoao-home-inverted-bg)" : "var(--yoao-home-elevated)",
                color: step === idx ? "var(--yoao-home-inverted-fg)" : "var(--yoao-home-ink-3)",
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </motion.div>
  );
}

function LidarCanvasSim({ step, onSelectStep }: CanvasSimProps) {
  const rot = -12 + step * 4;
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="flex-1 min-h-0 flex flex-col justify-between gap-2"
    >
      <svg
        viewBox="0 0 800 360"
        preserveAspectRatio="xMidYMid meet"
        className="w-full flex-1 min-h-0"
        role="img"
        aria-label="3D 点云与相机投影演示"
      >
        <g transform="translate(275, 190)">
          {[54, 106, 158].map((r) => (
            <circle
              key={r}
              cx="0"
              cy="0"
              r={r}
              fill="none"
              stroke="var(--yoao-home-hairline)"
              strokeWidth="1"
            />
          ))}
          <line
            x1="-168"
            y1="0"
            x2="168"
            y2="0"
            stroke="var(--yoao-home-hairline)"
            strokeWidth="1"
          />
          <line
            x1="0"
            y1="-160"
            x2="0"
            y2="160"
            stroke="var(--yoao-home-hairline)"
            strokeWidth="1"
          />

          {LIDAR_POINTS.map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r="2"
              fill="var(--yoao-home-ink-3)"
              opacity="0.72"
            />
          ))}

          <circle cx="0" cy="0" r="3.5" fill="var(--yoao-home-ink-1)" />

          <motion.g
            onClick={() => onSelectStep((step + 1) % 4)}
            style={{ cursor: "pointer" }}
            animate={{ x: 30 + step * 10, y: -48 + step * 5, rotate: rot }}
            transition={{ type: "spring", stiffness: 200, damping: 26 }}
          >
            <rect
              x="-30"
              y="-15"
              width="60"
              height="30"
              fill="var(--yoao-home-signal-soft)"
              stroke="var(--yoao-home-signal)"
              strokeWidth="1.5"
            />
            <line
              x1="30"
              y1="0"
              x2="46"
              y2="0"
              stroke="var(--yoao-home-signal)"
              strokeWidth="1.5"
            />
          </motion.g>
        </g>

        <g transform="translate(515, 62)">
          <rect
            width="250"
            height="176"
            rx="6"
            fill="var(--yoao-home-surface)"
            stroke="var(--yoao-home-hairline-strong)"
            strokeWidth="1"
          />
          <text
            x="14"
            y="26"
            fill="var(--yoao-home-ink-3)"
            fontSize="11"
            fontFamily="var(--docs-font-mono)"
          >
            CAM_FRONT · 3D PROJ
          </text>
          <motion.path
            d="M58 126 L92 80 L176 80 L194 126 Z M92 80 L92 140 L176 140 L176 80"
            fill="var(--yoao-home-canvas-fill)"
            stroke="var(--yoao-home-ink-1)"
            strokeWidth="1.3"
            animate={{ x: step * 4 }}
            transition={{ type: "spring", stiffness: 220, damping: 28 }}
          />
          <text
            x="14"
            y="160"
            fill="var(--yoao-home-signal)"
            fontSize="11"
            fontFamily="var(--docs-font-mono)"
          >
            ✓ 外参投影已同步
          </text>
        </g>

        <text
          x="24"
          y="28"
          fill="var(--yoao-home-ink-3)"
          fontSize="11"
          fontFamily="var(--docs-font-mono)"
        >
          BEV 15m / 30m / 50m · 点击 3D 框推进帧
        </text>
      </svg>

      <div
        className="flex flex-wrap items-center justify-between gap-1.5 rounded-[6px] px-3 py-2 yoao-home-mono text-[11px] shrink-0"
        style={{
          backgroundColor: "var(--yoao-home-surface)",
          boxShadow: "var(--yoao-home-ghost-ring)",
        }}
      >
        <span style={{ color: "var(--yoao-home-ink-2)" }}>
          center (12.4, -3.1, 0.8) · size 4.6 × 1.9 × 1.5 m
        </span>
        <span style={{ color: "var(--yoao-home-ink-3)" }}>三视图 + 传感器融合</span>
      </div>
    </motion.div>
  );
}

export default HeroWorkbenchSim;
