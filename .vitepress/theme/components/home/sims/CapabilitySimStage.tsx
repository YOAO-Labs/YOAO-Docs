import { useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Check, RotateCcw, X } from "lucide-react";
import type { ChapterId } from "../home-data";

type CandidateStatus = "pending" | "accepted" | "rejected";
type DockPreset = "standard" | "focus" | "review";
type TrainingRunId = "r14" | "r15";

interface CandidateItem {
  readonly id: string;
  readonly label: string;
  readonly model: string;
  readonly score: string;
  readonly status: CandidateStatus;
}

interface TrainingRunMetrics {
  readonly version: string;
  readonly trainer: string;
  readonly map50: string;
  readonly delta: string;
  readonly path: string;
  readonly endY: number;
  readonly state: string;
}

const CHAPTER_HEADERS: Record<ChapterId, string> = {
  workbench: "WORKBENCH / PYRAMID & DOCKING",
  review: "AI REVIEW / KEYBOARD TRIAGE",
  learning: "ONLINE LEARNING / VERSION & RUN",
};

const DOCK_PRESETS: readonly (readonly [DockPreset, string])[] = [
  ["standard", "标准标注"],
  ["focus", "专注画布"],
  ["review", "审核协作"],
];

const QUEUE_TASK_IDS = ["T-0417", "T-0418", "T-0419"] as const;

const INITIAL_CANDIDATES: readonly CandidateItem[] = [
  { id: "c1", label: "vehicle_sedan", model: "SAM3", score: "0.96", status: "pending" },
  {
    id: "c2",
    label: "plate_text · 京A8·***",
    model: "RapidOCR",
    score: "0.93",
    status: "pending",
  },
  { id: "c3", label: "traffic_cone", model: "YOLO", score: "0.87", status: "pending" },
];

const TRAINING_RUNS: Record<TrainingRunId, TrainingRunMetrics> = {
  r14: {
    version: "ds-frozen-v1.4 · 1,620 张已审核",
    trainer: "yoao.trainer.libreyolo · yolov9-s",
    map50: "0.872",
    delta: "基线轮次",
    path: "M 16 112 L 74 92 L 132 72 L 190 60 L 248 52 L 306 46 L 364 43",
    endY: 43,
    state: "历史对照实验",
  },
  r15: {
    version: "ds-frozen-v1.5 · 2,480 张已审核",
    trainer: "yoao.trainer.ultralytics · yolo11n-seg",
    map50: "0.914",
    delta: "+0.042 vs v1.4",
    path: "M 16 106 L 74 78 L 132 54 L 190 40 L 248 30 L 306 23 L 364 19",
    endY: 19,
    state: "✓ 已审批并设为默认预标",
  },
};

export interface CapabilitySimStageProps {
  chapter: ChapterId;
}

export function CapabilitySimStage({ chapter }: CapabilitySimStageProps) {
  return (
    <MotionConfig reducedMotion="user">
      <div data-capability-sim={chapter} className="yoao-home-stage overflow-hidden">
        <div
          className="flex items-center justify-between px-4 py-2.5 yoao-home-mono text-[11px]"
          style={{
            borderBottom: "1px solid var(--yoao-home-hairline)",
            color: "var(--yoao-home-ink-3)",
          }}
        >
          <span>{CHAPTER_HEADERS[chapter]}</span>
          <span style={{ color: "var(--yoao-home-ink-4)" }}>INTERACTIVE MOCK</span>
        </div>

        <div className="p-5 min-h-[360px] flex flex-col justify-between">
          <AnimatePresence mode="wait">
            {chapter === "workbench" && <WorkbenchDetailSim key="workbench" />}
            {chapter === "review" && <CandidateReviewSim key="review" />}
            {chapter === "learning" && <OnlineLearningSim key="learning" />}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}

function WorkbenchDetailSim() {
  const [preset, setPreset] = useState<DockPreset>("standard");

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.22 }}
      className="flex-1 flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px]" style={{ color: "var(--yoao-home-ink-2)" }}>
          命名布局预设与超大图金字塔切片
        </span>
        <div className="flex items-center gap-1">
          {DOCK_PRESETS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setPreset(id)}
              className="rounded-[5px] px-2.5 py-1 text-[11px] yoao-home-mono cursor-pointer transition-colors"
              style={{
                backgroundColor:
                  preset === id ? "var(--yoao-home-inverted-bg)" : "var(--yoao-home-elevated)",
                color:
                  preset === id ? "var(--yoao-home-inverted-fg)" : "var(--yoao-home-ink-3)",
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div
        className="grid gap-2 rounded-[8px] p-2.5 h-[220px]"
        style={{
          backgroundColor: "var(--yoao-home-canvas)",
          boxShadow: "var(--yoao-home-ghost-ring)",
          gridTemplateColumns:
            preset === "focus"
              ? "0px minmax(0, 1fr) 0px"
              : preset === "review"
                ? "0px minmax(0, 1fr) 124px"
                : "96px minmax(0, 1fr) 112px",
          transition: "grid-template-columns 260ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        <div
          className="overflow-hidden rounded-[5px] flex flex-col gap-1.5"
          style={{
            backgroundColor: preset === "standard" ? "var(--yoao-home-surface)" : "transparent",
            boxShadow: preset === "standard" ? "var(--yoao-home-ghost-ring)" : "none",
            padding: preset === "standard" ? "8px" : "0px",
          }}
        >
          <span
            className="yoao-home-mono text-[10px]"
            style={{ color: "var(--yoao-home-ink-4)" }}
          >
            QUEUE
          </span>
          {QUEUE_TASK_IDS.map((taskId, idx) => (
            <div
              key={taskId}
              className="rounded-[3px] px-1.5 py-1 yoao-home-mono text-[10px]"
              style={{
                backgroundColor: idx === 1 ? "var(--yoao-home-elevated)" : "transparent",
                color: idx === 1 ? "var(--yoao-home-ink-1)" : "var(--yoao-home-ink-3)",
              }}
            >
              {taskId}
            </div>
          ))}
        </div>

        <div
          className="relative rounded-[5px] p-3 flex flex-col justify-between overflow-hidden min-w-0"
          style={{
            backgroundColor: "var(--yoao-home-surface)",
            boxShadow: "var(--yoao-home-ghost-ring)",
          }}
        >
          <div className="flex items-center justify-between gap-2 yoao-home-mono text-[10px]">
            <span className="truncate" style={{ color: "var(--yoao-home-ink-3)" }}>
              TILE PYRAMID 16384×12288
            </span>
            <span className="shrink-0" style={{ color: "var(--yoao-home-signal)" }}>
              L2 SHARP
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1 my-2 flex-1">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-[3px]"
                style={{
                  backgroundColor:
                    idx === 2 || idx === 5
                      ? "var(--yoao-home-elevated)"
                      : "var(--yoao-home-subtle)",
                  boxShadow:
                    idx === 2 || idx === 5
                      ? "0 0 0 1px var(--yoao-home-hairline-strong)"
                      : "none",
                }}
              />
            ))}
          </div>
          <div
            className="yoao-home-mono text-[10px] truncate"
            style={{ color: "var(--yoao-home-ink-4)" }}
          >
            原图坐标恒定 · 无需 WebGPU
          </div>
        </div>

        <div
          className="overflow-hidden rounded-[5px] flex flex-col justify-between"
          style={{
            backgroundColor: preset !== "focus" ? "var(--yoao-home-surface)" : "transparent",
            boxShadow: preset !== "focus" ? "var(--yoao-home-ghost-ring)" : "none",
            padding: preset !== "focus" ? "8px" : "0px",
          }}
        >
          <div className="space-y-1.5">
            <span
              className="yoao-home-mono text-[10px]"
              style={{ color: "var(--yoao-home-ink-4)" }}
            >
              INSPECTOR
            </span>
            <div
              className="yoao-home-mono text-[10px]"
              style={{ color: "var(--yoao-home-ink-2)" }}
            >
              AI 待审 · 2
            </div>
            <div
              className="yoao-home-mono text-[10px]"
              style={{ color: "var(--yoao-home-ink-2)" }}
            >
              人工标注 · 11
            </div>
          </div>
          <div
            className="yoao-home-mono text-[10px]"
            style={{ color: "var(--yoao-home-ink-4)" }}
          >
            按账号跨任务记忆
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 yoao-home-mono text-[11px]">
        <div className="yoao-home-card px-3 py-2">
          <div style={{ color: "var(--yoao-home-ink-4)" }}>离线持久化</div>
          <div style={{ color: "var(--yoao-home-ink-1)" }}>IndexedDB 隔离队列</div>
        </div>
        <div className="yoao-home-card px-3 py-2">
          <div style={{ color: "var(--yoao-home-ink-4)" }}>父子联动</div>
          <div style={{ color: "var(--yoao-home-ink-1)" }}>Alt 同步拖动子框</div>
        </div>
        <div className="yoao-home-card px-3 py-2">
          <div style={{ color: "var(--yoao-home-ink-4)" }}>快捷键面板</div>
          <div style={{ color: "var(--yoao-home-ink-1)" }}>冲突拦截与自定义</div>
        </div>
      </div>
    </motion.div>
  );
}

function CandidateReviewSim() {
  const [items, setItems] = useState<CandidateItem[]>(() => [...INITIAL_CANDIDATES]);
  const [selectedId, setSelectedId] = useState<string>("c1");

  const decide = (status: Exclude<CandidateStatus, "pending">) => {
    const nextItems = items.map((item) =>
      item.id === selectedId ? { ...item, status } : item,
    );
    setItems(nextItems);
    const nextPending = nextItems.find((i) => i.status === "pending");
    if (nextPending) setSelectedId(nextPending.id);
  };

  const cycleTab = () => {
    const idx = items.findIndex((i) => i.id === selectedId);
    const next = items[(idx + 1) % items.length];
    if (next) setSelectedId(next.id);
  };

  const reset = () => {
    setItems([...INITIAL_CANDIDATES]);
    setSelectedId("c1");
  };

  const pendingCount = items.filter((i) => i.status === "pending").length;
  const acceptedCount = items.filter((i) => i.status === "accepted").length;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.22 }}
      className="flex-1 flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="yoao-home-mono text-[12px]"
          style={{ color: "var(--yoao-home-ink-2)" }}
        >
          待审 {pendingCount} · 已采纳 {acceptedCount}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={cycleTab}
            className="yoao-home-btn-ghost h-7! px-2.5! text-[12px]! yoao-home-mono"
          >
            Tab 切换
          </button>
          <button
            type="button"
            onClick={() => decide("accepted")}
            className="yoao-home-btn-primary h-7! px-2.5! text-[12px]! yoao-home-mono"
          >
            A 采纳
          </button>
          <button
            type="button"
            onClick={() => decide("rejected")}
            className="yoao-home-btn-ghost h-7! px-2.5! text-[12px]! yoao-home-mono"
          >
            D 驳回
          </button>
          <button
            type="button"
            onClick={reset}
            aria-label="重置候选队列"
            className="yoao-home-btn-ghost h-7! w-7! p-0!"
          >
            <RotateCcw size={12} />
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {items.map((item) => {
          const isSelected = item.id === selectedId;
          return (
            <motion.button
              key={item.id}
              layout
              type="button"
              onClick={() => setSelectedId(item.id)}
              className="w-full flex items-center justify-between rounded-[6px] px-3.5 py-3 text-left cursor-pointer transition-colors"
              style={{
                backgroundColor: isSelected
                  ? "var(--yoao-home-elevated)"
                  : "var(--yoao-home-canvas)",
                boxShadow: isSelected
                  ? "0 0 0 1px var(--yoao-home-ink-1)"
                  : "var(--yoao-home-ghost-ring)",
                opacity: item.status === "rejected" ? 0.45 : 1,
              }}
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="yoao-home-mono text-[12px]"
                    style={{
                      color: "var(--yoao-home-ink-1)",
                      textDecoration: item.status === "rejected" ? "line-through" : "none",
                    }}
                  >
                    {item.label}
                  </span>
                  <span
                    className="rounded-[4px] px-1.5 py-0.5 yoao-home-mono text-[10px]"
                    style={{
                      backgroundColor: "var(--yoao-home-subtle)",
                      color: "var(--yoao-home-ink-3)",
                    }}
                  >
                    {item.model} · {item.score}
                  </span>
                </div>
                <div
                  className="yoao-home-mono text-[11px]"
                  style={{ color: "var(--yoao-home-ink-4)" }}
                >
                  {item.status === "pending" && "来源：模型预标（尚未写入正式标注）"}
                  {item.status === "accepted" && "已采纳为正式标注 · 保留模型溯源"}
                  {item.status === "rejected" && "已驳回 · 不会进入训练真值"}
                </div>
              </div>

              <div className="shrink-0 ml-3">
                {item.status === "accepted" && (
                  <span
                    className="inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 yoao-home-mono text-[11px]"
                    style={{
                      backgroundColor: "var(--yoao-home-signal-soft)",
                      color: "var(--yoao-home-signal)",
                    }}
                  >
                    <Check size={11} /> 已采纳
                  </span>
                )}
                {item.status === "rejected" && (
                  <span
                    className="inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 yoao-home-mono text-[11px]"
                    style={{
                      backgroundColor: "var(--yoao-home-subtle)",
                      color: "var(--yoao-home-ink-3)",
                    }}
                  >
                    <X size={11} /> 已驳回
                  </span>
                )}
                {item.status === "pending" && (
                  <span
                    className="yoao-home-mono text-[11px]"
                    style={{ color: "var(--yoao-home-ink-3)" }}
                  >
                    {isSelected ? "当前焦点" : "待裁决"}
                  </span>
                )}
              </div>
            </motion.button>
          );
        })}
      </div>

      <div
        className="rounded-[6px] px-3 py-2 yoao-home-mono text-[11px] flex flex-wrap items-center justify-between gap-2"
        style={{
          backgroundColor: "var(--yoao-home-canvas)",
          boxShadow: "var(--yoao-home-ghost-ring)",
        }}
      >
        <span style={{ color: "var(--yoao-home-ink-3)" }}>决策后自动前进：开启</span>
        <span style={{ color: "var(--yoao-home-ink-2)" }}>点击按钮即可体验交互流转</span>
      </div>
    </motion.div>
  );
}

function OnlineLearningSim() {
  const [run, setRun] = useState<TrainingRunId>("r15");
  const metrics = TRAINING_RUNS[run];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.22 }}
      className="flex-1 flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="yoao-home-mono text-[12px]"
          style={{ color: "var(--yoao-home-ink-2)" }}
        >
          {metrics.version}
        </div>
        <div className="flex items-center gap-1">
          {(["r14", "r15"] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setRun(id)}
              className="rounded-[5px] px-2.5 py-1 yoao-home-mono text-[11px] cursor-pointer"
              style={{
                backgroundColor:
                  run === id ? "var(--yoao-home-inverted-bg)" : "var(--yoao-home-elevated)",
                color: run === id ? "var(--yoao-home-inverted-fg)" : "var(--yoao-home-ink-3)",
              }}
            >
              {id === "r14" ? "Run #14" : "Run #15"}
            </button>
          ))}
        </div>
      </div>

      <div
        className="rounded-[6px] p-4 space-y-3"
        style={{
          backgroundColor: "var(--yoao-home-canvas)",
          boxShadow: "var(--yoao-home-ghost-ring)",
        }}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <div className="yoao-home-eyebrow">VAL mAP@50</div>
            <div className="mt-1 flex items-baseline gap-2.5">
              <span
                className="yoao-home-mono text-[28px]"
                style={{ color: "var(--yoao-home-ink-1)" }}
              >
                {metrics.map50}
              </span>
              <span
                className="yoao-home-mono text-[12px]"
                style={{
                  color: run === "r15" ? "var(--yoao-home-signal)" : "var(--yoao-home-ink-3)",
                }}
              >
                {metrics.delta}
              </span>
            </div>
          </div>
          <span
            className="yoao-home-mono text-[11px]"
            style={{ color: "var(--yoao-home-ink-3)" }}
          >
            50 epochs · 断网容器
          </span>
        </div>

        <svg
          viewBox="0 0 380 124"
          className="w-full h-[116px]"
          role="img"
          aria-label="验证集 mAP 曲线"
        >
          {[24, 56, 88, 114].map((y) => (
            <line
              key={y}
              x1="16"
              y1={y}
              x2="364"
              y2={y}
              stroke="var(--yoao-home-hairline)"
              strokeWidth="1"
            />
          ))}
          <motion.path
            key={run}
            d={metrics.path}
            fill="none"
            stroke="var(--yoao-home-ink-1)"
            strokeWidth="1.6"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          />
          <circle cx="364" cy={metrics.endY} r="3.5" fill="var(--yoao-home-signal)" />
        </svg>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 yoao-home-mono text-[11px]">
        <div className="yoao-home-card px-3 py-2">
          <div style={{ color: "var(--yoao-home-ink-4)" }}>训练器回执</div>
          <div className="truncate" style={{ color: "var(--yoao-home-ink-1)" }}>
            {metrics.trainer}
          </div>
        </div>
        <div className="yoao-home-card px-3 py-2">
          <div style={{ color: "var(--yoao-home-ink-4)" }}>回流状态</div>
          <div
            style={{
              color: run === "r15" ? "var(--yoao-home-signal)" : "var(--yoao-home-ink-2)",
            }}
          >
            {metrics.state}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export default CapabilitySimStage;
