<script setup lang="ts">
import { ref } from "vue";
import type { ComponentType } from "react";
import { withBase } from "vitepress";
import { Motion } from "motion-v";
import { ArrowDown, ArrowRight } from "lucide-vue-next";
import { HOME_STATS } from "./home-data";
import { useWorkbenchStageReveal } from "./motion";
import ReactIsland from "./ReactIsland.vue";

const sectionRef = ref<HTMLElement | null>(null);

const {
  introOpacity,
  introY,
  introScale,
  veilOpacity,
  stageScale,
  stageOpacity,
  interactive,
  reduced,
} = useWorkbenchStageReveal(sectionRef);

const loadHeroSim = async (): Promise<{
  default: ComponentType<Record<string, unknown>>;
}> => {
  const [{ createElement }, { HeroWorkbenchSim }] = await Promise.all([
    import("react"),
    import("./sims/HeroWorkbenchSim"),
  ]);
  const Island: ComponentType<Record<string, unknown>> = (rawProps) =>
    createElement(HeroWorkbenchSim, {
      interactive: typeof rawProps.interactive === "boolean" ? rawProps.interactive : true,
    });
  return { default: Island };
};

function scrollToInteractiveStage(): void {
  const el = sectionRef.value;
  if (!el || typeof window === "undefined") return;
  const travel = Math.max(0, el.offsetHeight - window.innerHeight);
  const sectionTop = el.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({
    top: sectionTop + Math.round(travel * 0.72),
    behavior: reduced.value ? "auto" : "smooth",
  });
}
</script>

<template>
  <section id="intro" ref="sectionRef" class="relative min-h-[185svh] lg:min-h-[215svh]">
    <div
      class="sticky w-full overflow-hidden flex items-center justify-center"
      :style="{
        top: 'var(--vp-nav-height, 64px)',
        height: 'calc(100svh - var(--vp-nav-height, 64px))',
      }"
    >
      <Motion
        data-workbench-stage
        :style="{ scale: stageScale, opacity: stageOpacity }"
        class="relative z-10 w-full max-w-[1440px] px-4 sm:px-6 lg:px-10 will-change-transform flex items-center justify-center"
      >
        <div
          class="w-full"
          :style="{
            maxWidth: 'min(100%, calc((100svh - var(--vp-nav-height, 64px) - 52px) * 16 / 9))',
          }"
        >
          <ReactIsland
            :loader="loadHeroSim"
            :component-props="{ interactive }"
            min-height-class="aspect-[16/9] min-h-[420px]"
          />
        </div>
      </Motion>

      <Motion
        aria-hidden="true"
        data-hero-veil
        :style="{ opacity: veilOpacity }"
        class="yoao-home-veil pointer-events-none absolute inset-0 z-20 will-change-[opacity]"
      />

      <Motion
        data-hero-intro
        :style="{
          opacity: introOpacity,
          y: introY,
          scale: introScale,
        }"
        :class="[
          'absolute inset-0 z-30 flex flex-col justify-center will-change-transform',
          interactive ? 'pointer-events-none' : 'pointer-events-auto',
        ]"
      >
        <div class="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-10">
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-end">
            <div class="lg:col-span-7 space-y-5">
              <div class="yoao-home-eyebrow">YOAO · YOU ONLY ANNOTATE ONCE</div>
              <h1 class="yoao-home-display text-[42px] sm:text-[56px] lg:text-[64px]">
                多模态标注，
                <br />
                一次确认为止。
              </h1>
            </div>

            <div class="lg:col-span-5 space-y-6 lg:pb-1.5">
              <p
                class="text-[16px] leading-[1.68]"
                :style="{ color: 'var(--yoao-home-ink-2)' }"
              >
                开源可自托管的 AI 辅助标注与在线学习平台。覆盖图像、视频与 3D 点云工作台，内置
                <span class="yoao-home-mono" :style="{ color: 'var(--yoao-home-ink-1)' }">
                  {{ HOME_STATS.apiRoutes }}
                </span>
                条路由与
                <span class="yoao-home-mono" :style="{ color: 'var(--yoao-home-ink-1)' }">
                  {{ HOME_STATS.extensionPoints }}
                </span>
                大扩展协议。
              </p>

              <div class="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  class="yoao-home-btn-primary"
                  @click="scrollToInteractiveStage"
                >
                  <span>激活 16:9 工作台</span>
                  <ArrowDown :size="14" />
                </button>
                <a :href="withBase('/sdk/quickstart')" class="yoao-home-btn-ghost">
                  <span>CLI 与 SDK</span>
                </a>
                <a
                  :href="withBase('/user-guide/getting-started')"
                  class="inline-flex items-center gap-1 px-2 py-1.5 yoao-home-mono text-[12px]"
                  :style="{ color: 'var(--yoao-home-ink-2)' }"
                >
                  <span>阅读文档</span>
                  <ArrowRight :size="12" />
                </a>
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          class="absolute bottom-7 left-1/2 -translate-x-1/2 inline-flex items-center gap-2 yoao-home-mono text-[11px] tracking-[0.06em] cursor-pointer whitespace-nowrap"
          :style="{ color: 'var(--yoao-home-ink-3)' }"
          @click="scrollToInteractiveStage"
        >
          <span>向下滚动 · 淡出介绍并操作 16:9 工作台</span>
          <ArrowDown :size="12" />
        </button>
      </Motion>
    </div>
  </section>
</template>
