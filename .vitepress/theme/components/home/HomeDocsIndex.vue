<script setup lang="ts">
import { ref } from "vue";
import { withBase } from "vitepress";
import { Motion } from "motion-v";
import { ArrowRight, ArrowUpRight } from "lucide-vue-next";
import { DOC_PILLARS, HOME_STATS } from "./home-data";
import { useSectionScrub } from "./motion";

const sectionRef = ref<HTMLElement | null>(null);
const { y, opacity } = useSectionScrub(sectionRef, { travelY: 18, opacityFrom: 0.35 });
</script>

<template>
  <section id="docs" ref="sectionRef" class="pt-28 pb-16 md:pt-36 md:pb-20">
    <Motion
      as="div"
      :style="{ y, opacity }"
      class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 will-change-transform"
    >
      <div class="flex flex-wrap items-end justify-between gap-4 mb-10">
        <div class="flex flex-col gap-3">
          <div class="yoao-home-eyebrow">DOCUMENTATION INDEX</div>
          <h2 class="yoao-home-heading m-0 text-[32px] md:text-[42px]">
            按职责直接进入文档。
          </h2>
        </div>
        <span class="yoao-home-mono text-[12px] text-home-ink-3">
          共 {{ HOME_STATS.docPages }} 篇文档 · 与主仓及官方插件同步校验
        </span>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <a
          v-for="pillar in DOC_PILLARS"
          :key="pillar.index"
          :href="withBase(pillar.href)"
          class="group yoao-home-card flex flex-col justify-between gap-6 p-6 no-underline transition-colors hover:bg-home-elevated"
        >
          <div class="flex flex-col gap-2.5">
            <div class="flex items-center justify-between">
              <span class="yoao-home-mono text-[11px] text-home-ink-4">
                {{ pillar.index }}
              </span>
              <ArrowUpRight
                :size="14"
                aria-hidden="true"
                class="text-home-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              />
            </div>
            <div class="text-[17px] font-[450] tracking-[-0.015em] text-home-ink-1">
              {{ pillar.title }}
            </div>
            <p class="m-0 text-[14px] leading-[1.6] text-home-ink-2">
              {{ pillar.summary }}
            </p>
          </div>

          <div class="yoao-home-mono text-[11px] text-home-ink-4">
            {{ pillar.href }}
          </div>
        </a>
      </div>

      <div class="mt-28 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div class="flex flex-col gap-1.5">
          <div class="yoao-home-heading text-[24px] md:text-[28px]">
            用 Docker Compose 在私有环境启动 YOAO。
          </div>
          <p class="m-0 text-[14px] text-home-ink-3">
            开源 MIT 许可，支持本地开发、单机生产与局域网隔离部署。
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <a :href="withBase('/user-guide/getting-started')" class="yoao-home-btn-primary">
            <span>阅读快速上手</span>
            <ArrowRight :size="14" aria-hidden="true" />
          </a>
          <a :href="withBase('/ops/deploy/')" class="yoao-home-btn-ghost">
            <span>部署运维指南</span>
          </a>
          <a
            href="https://github.com/YOAO-Labs/YOAO"
            target="_blank"
            rel="noreferrer"
            class="yoao-home-btn-ghost"
          >
            <span>GitHub 仓库</span>
            <ArrowUpRight :size="14" aria-hidden="true" />
          </a>
        </div>
      </div>

      <footer
        class="mt-16 pt-6 flex flex-wrap items-center justify-between gap-3 yoao-home-mono text-[11px] text-home-ink-4"
      >
        <span>© 2026 YOAO · Released under the MIT License.</span>
      </footer>
    </Motion>
  </section>
</template>
