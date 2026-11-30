import { computed, ref, watch, type Ref } from "vue";
import { usePreferredReducedMotion } from "@vueuse/core";
import { useMotionValueEvent, useScroll, useSpring, useTransform } from "motion-v";
import { chapterSegmentProgress, lerpRange, resolveChapterIndex } from "./motion-math";

export { chapterSegmentProgress, lerpRange, resolveChapterIndex };

export const HOME_SCROLL_SPRING = {
  stiffness: 220,
  damping: 32,
  mass: 0.2,
} as const;

type ScrollOffset = [string, string];

export function useReducedMotionFlag() {
  const pref = usePreferredReducedMotion();
  return computed(() => pref.value === "reduce");
}

export function useSectionScrub(
  target: Ref<HTMLElement | null>,
  options?: {
    travelY?: number;
    opacityFrom?: number;
    offset?: ScrollOffset;
  },
) {
  const reduced = useReducedMotionFlag();
  const travelY = Math.min(28, options?.travelY ?? 20);
  const opacityFrom = options?.opacityFrom ?? 0.32;

  const { scrollYProgress } = useScroll({
    target,
    offset: (options?.offset ?? ["start end", "start 0.45"]) as never,
  });

  const smooth = useSpring(scrollYProgress, HOME_SCROLL_SPRING);
  const y = useTransform(smooth, (v) => (reduced.value ? 0 : lerpRange(v, 0, 1, travelY, 0)));
  const opacity = useTransform(smooth, (v) =>
    reduced.value ? 1 : lerpRange(v, 0, 1, opacityFrom, 1),
  );

  return { progress: scrollYProgress, smooth, y, opacity, reduced };
}

export function useWorkbenchStageReveal(target: Ref<HTMLElement | null>) {
  const reduced = useReducedMotionFlag();
  const interactive = ref(reduced.value);

  const { scrollYProgress } = useScroll({
    target,
    offset: ["start start", "end end"] as never,
  });

  const smooth = useSpring(scrollYProgress, HOME_SCROLL_SPRING);

  const introOpacity = useTransform(smooth, (v) =>
    reduced.value ? 0 : lerpRange(v, 0, 0.42, 1, 0),
  );
  const introY = useTransform(smooth, (v) =>
    reduced.value ? 0 : lerpRange(v, 0, 0.44, 0, -34),
  );
  const introScale = useTransform(smooth, (v) =>
    reduced.value ? 1 : lerpRange(v, 0, 0.44, 1, 0.98),
  );

  const veilOpacity = useTransform(smooth, (v) =>
    reduced.value ? 0 : lerpRange(v, 0.04, 0.52, 1, 0),
  );
  const stageScale = useTransform(smooth, (v) =>
    reduced.value ? 1 : lerpRange(v, 0, 0.56, 1.028, 1),
  );
  const stageOpacity = useTransform(smooth, (v) =>
    reduced.value ? 1 : lerpRange(v, 0, 0.48, 0.84, 1),
  );

  useMotionValueEvent(scrollYProgress, "change", (latest) => {
    if (reduced.value) {
      interactive.value = true;
      return;
    }
    const ready = latest >= 0.46;
    if (interactive.value !== ready) interactive.value = ready;
  });

  watch(reduced, (isReduced) => {
    if (isReduced) interactive.value = true;
  });

  return {
    progress: scrollYProgress,
    smooth,
    introOpacity,
    introY,
    introScale,
    veilOpacity,
    stageScale,
    stageOpacity,
    interactive,
    reduced,
  };
}

export function useStickyChapters(target: Ref<HTMLElement | null>, count: number) {
  const reduced = useReducedMotionFlag();
  const activeIndex = ref(0);
  let manualLockUntil = 0;

  const { scrollYProgress } = useScroll({
    target,
    offset: ["start 0.12", "end 0.96"] as never,
  });

  const smooth = useSpring(scrollYProgress, HOME_SCROLL_SPRING);
  const frameY = useTransform(smooth, (v) =>
    reduced.value ? 0 : lerpRange(v, 0, 1, 12, -12),
  );
  const segmentScales = Array.from({ length: count }, (_, idx) =>
    useTransform(smooth, (v) =>
      reduced.value ? (activeIndex.value === idx ? 1 : 0) : chapterSegmentProgress(v, idx, count),
    ),
  );

  useMotionValueEvent(scrollYProgress, "change", (latest) => {
    if (Date.now() < manualLockUntil) return;
    const next = resolveChapterIndex(latest, count);
    if (activeIndex.value !== next) activeIndex.value = next;
  });

  function selectChapter(idx: number): void {
    activeIndex.value = idx;
    manualLockUntil = Date.now() + 900;
  }

  return {
    progress: scrollYProgress,
    smooth,
    frameY,
    segmentScales,
    activeIndex,
    selectChapter,
    reduced,
  };
}
