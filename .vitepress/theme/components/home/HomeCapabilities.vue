<script setup lang="ts">
import { computed, ref } from "vue";
import type { ComponentType } from "react";
import { withBase } from "vitepress";
import { AnimatePresence, Motion } from "motion-v";
import { ArrowRight } from "lucide-vue-next";
import { CAPABILITY_CHAPTERS, type ChapterId } from "./home-data";
import { useStickyChapters } from "./motion";
import ReactIsland from "./ReactIsland.vue";

const sectionRef = ref<HTMLElement | null>(null);

const { frameY, segmentScales, activeIndex, selectChapter, reduced } = useStickyChapters(
  sectionRef,
  CAPABILITY_CHAPTERS.length,
);

const activeChapter = computed(
  () => CAPABILITY_CHAPTERS[activeIndex.value] ?? CAPABILITY_CHAPTERS[0],
);

function isChapterId(value: unknown): value is ChapterId {
  return value === "workbench" || value === "review" || value === "learning";
}

const loadCapabilitySim = async (): Promise<{
  default: ComponentType<Record<string, unknown>>;
}> => {
  const [{ createElement }, { CapabilitySimStage }] = await Promise.all([
    import("react"),
    import("./sims/CapabilitySimStage"),
  ]);
  const Island: ComponentType<Record<string, unknown>> = (rawProps) =>
    createElement(CapabilitySimStage, {
      chapter: isChapterId(rawProps.chapter) ? rawProps.chapter : "workbench",
    });
  return { default: Island };
};

function handleSelectChapter(idx: number): void {
  selectChapter(idx);
  const el = sectionRef.value;
  if (!el || typeof window === "undefined" || window.innerWidth < 1024) return;
  const travel = Math.max(0, el.offsetHeight - window.innerHeight);
  const targetFrac = (idx + 0.45) / CAPABILITY_CHAPTERS.length;
  const sectionTop = el.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({
    top: Math.round(sectionTop + travel * targetFrac),
    behavior: reduced.value ? "auto" : "smooth",
  });
}
</script>

<template>
  <section id="capabilities" ref="sectionRef" class="relative py-28 md:py-36 lg:min-h-[1760px]">
    <div
      class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 lg:sticky lg:top-[calc(var(--vp-nav-height,64px)+32px)]"
    >
      <div class="mb-14 md:mb-16 max-w-[680px] space-y-3">
        <div class="yoao-home-eyebrow">CORE WORKFLOW · SCROLL TO EXPLORE</div>
        <h2 class="yoao-home-heading text-[32px] md:text-[44px]">
          从工作台标注到模型回流，
          <br />
          每一步都有清晰边界。
        </h2>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-center">
        <div class="lg:col-span-5 flex flex-col justify-between space-y-10">
          <div role="tablist" aria-label="核心能力阶段" class="grid grid-cols-3 gap-4">
            <button
              v-for="(chapter, idx) in CAPABILITY_CHAPTERS"
              :key="chapter.id"
              role="tab"
              type="button"
              :aria-selected="idx === activeIndex"
              class="group text-left cursor-pointer space-y-2.5"
              @click="handleSelectChapter(idx)"
            >
              <div class="flex items-baseline gap-2 yoao-home-mono">
                <span
                  class="text-[11px] transition-colors"
                  :style="{
                    color:
                      idx === activeIndex ? 'var(--yoao-home-ink-1)' : 'var(--yoao-home-ink-4)',
                  }"
                >
                  {{ chapter.index }}
                </span>
                <span
                  class="text-[12px] transition-colors"
                  :style="{
                    color:
                      idx === activeIndex ? 'var(--yoao-home-ink-1)' : 'var(--yoao-home-ink-3)',
                    fontWeight: idx === activeIndex ? 500 : 400,
                  }"
                >
                  {{ chapter.shortLabel }}
                </span>
              </div>

              <div
                class="relative h-[1.5px] w-full overflow-hidden"
                :style="{ backgroundColor: 'var(--yoao-home-hairline)' }"
              >
                <Motion
                  as="span"
                  aria-hidden="true"
                  class="absolute inset-0 origin-left"
                  :style="{
                    scaleX: reduced ? (idx === activeIndex ? 1 : 0) : segmentScales[idx],
                    backgroundColor: 'var(--yoao-home-ink-1)',
                  }"
                />
              </div>
            </button>
          </div>

          <div class="min-h-[250px] flex flex-col justify-center">
            <AnimatePresence mode="wait" :initial="false">
              <Motion
                :key="activeChapter.id"
                :data-active-chapter="activeChapter.id"
                :initial="reduced ? { opacity: 1 } : { opacity: 0, y: 14 }"
                :animate="{ opacity: 1, y: 0 }"
                :exit="reduced ? { opacity: 1 } : { opacity: 0, y: -14 }"
                :transition="{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }"
                class="space-y-5"
              >
                <div class="flex items-center gap-2.5">
                  <span
                    class="yoao-home-mono text-[12px]"
                    :style="{ color: 'var(--yoao-home-ink-1)' }"
                  >
                    {{ activeChapter.index }}
                  </span>
                  <span class="yoao-home-eyebrow">{{ activeChapter.eyebrow }}</span>
                </div>

                <h3 class="yoao-home-heading text-[26px] md:text-[30px]">
                  {{ activeChapter.title }}
                </h3>

                <p
                  class="text-[16px] leading-[1.74]"
                  :style="{ color: 'var(--yoao-home-ink-2)' }"
                >
                  {{ activeChapter.summary }}
                </p>

                <p
                  class="text-[14px] leading-[1.68]"
                  :style="{ color: 'var(--yoao-home-ink-3)' }"
                >
                  {{ activeChapter.detail }}
                </p>

                <div class="pt-2">
                  <a
                    :href="withBase(activeChapter.href)"
                    class="inline-flex items-center gap-1.5 yoao-home-mono text-[12px] transition-colors"
                    :style="{ color: 'var(--yoao-home-ink-1)' }"
                  >
                    <span>{{ activeChapter.docLabel }}</span>
                    <ArrowRight :size="13" />
                  </a>
                </div>
              </Motion>
            </AnimatePresence>
          </div>
        </div>

        <Motion :style="{ y: frameY }" class="lg:col-span-7 will-change-transform">
          <ReactIsland
            :loader="loadCapabilitySim"
            :component-props="{ chapter: activeChapter.id }"
            min-height-class="min-h-[404px]"
          />
          <div
            class="mt-3 flex items-center justify-between px-1 yoao-home-mono text-[11px]"
            :style="{ color: 'var(--yoao-home-ink-4)' }"
          >
            <span>向下或向上拖动切换阶段，也可点击上方编号直达</span>
            <span>{{ activeChapter.index }} / 0{{ CAPABILITY_CHAPTERS.length }}</span>
          </div>
        </Motion>
      </div>
    </div>
  </section>
</template>
