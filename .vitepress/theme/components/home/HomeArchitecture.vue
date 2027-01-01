<script setup lang="ts">
import { ref } from "vue";
import { withBase } from "vitepress";
import { Motion } from "motion-v";
import { HOME_STATS, PROTOCOL_ROWS, REPO_BOUNDARIES } from "./home-data";
import { useSectionScrub } from "./motion";

const sectionRef = ref<HTMLElement | null>(null);
const { y, opacity } = useSectionScrub(sectionRef, {
  travelY: 18,
  opacityFrom: 0.35,
});
</script>

<template>
  <section id="architecture" ref="sectionRef" class="py-28 md:py-36">
    <Motion
      as="div"
      :style="{ y, opacity }"
      class="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 will-change-transform"
    >
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end mb-12">
        <div class="lg:col-span-7 flex flex-col gap-3">
          <div class="yoao-home-eyebrow">EXTENSIBLE PROTOCOL LEDGER</div>
          <h2 class="yoao-home-heading m-0 text-[32px] md:text-[42px]">
            主仓与插件解耦，
            <br />
            四个受控扩展协议。
          </h2>
        </div>
        <p class="lg:col-span-5 m-0 text-[15px] leading-[1.68] text-home-ink-2">
          平台本体与插件 SDK 在主仓同提交演进，官方插件仓库与独立 SDK 分发包各守契约边界。当前官方维护
          <span class="yoao-home-mono text-home-ink-1">{{ HOME_STATS.officialPlugins.total }}</span>
          个插件，每个推理与训练插件均固定独立运行时，经镜像摘要与资格验收后向项目开放。
        </p>
      </div>

      <div class="yoao-home-card overflow-x-auto">
        <table class="w-full border-collapse text-left min-w-[720px]">
          <thead>
            <tr class="yoao-home-eyebrow border-b border-home-hairline">
              <th scope="col" class="py-3.5 px-5 font-normal">扩展点</th>
              <th scope="col" class="py-3.5 px-4 font-normal">协议标识</th>
              <th scope="col" class="py-3.5 px-4 font-normal">运行隔离</th>
              <th scope="col" class="py-3.5 px-4 font-normal">官方提供</th>
              <th scope="col" class="py-3.5 px-5 font-normal">代表实现</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, idx) in PROTOCOL_ROWS"
              :key="row.id"
              :class="idx < PROTOCOL_ROWS.length - 1 ? 'border-b border-home-hairline' : undefined"
            >
              <td class="py-4 px-5">
                <div class="text-[14px] font-[450] text-home-ink-1">
                  {{ row.name }}
                </div>
                <div class="yoao-home-mono text-[11px] text-home-ink-4">
                  {{ row.id }}
                </div>
              </td>
              <td class="py-4 px-4">
                <a
                  :href="withBase(row.href)"
                  class="yoao-home-mono text-[12px] text-home-ink-2 no-underline underline-offset-4 transition-colors hover:text-home-ink-1 hover:underline"
                >
                  {{ row.protocol }}
                </a>
              </td>
              <td class="py-4 px-4 text-[13px] text-home-ink-2">
                {{ row.runtime }}
              </td>
              <td class="py-4 px-4 yoao-home-mono text-[12px] whitespace-nowrap text-home-ink-1">
                {{ row.official }}
              </td>
              <td class="py-4 px-5 text-[13px] text-home-ink-3">
                {{ row.examples }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
        <a
          v-for="repo in REPO_BOUNDARIES"
          :key="repo.name"
          :href="withBase(repo.href)"
          class="yoao-home-card flex flex-col gap-1.5 px-5 py-4 no-underline transition-colors hover:bg-home-elevated"
        >
          <div class="flex items-center justify-between">
            <span class="yoao-home-mono text-[13px] text-home-ink-1">
              {{ repo.name }}
            </span>
            <span class="yoao-home-eyebrow">{{ repo.role }}</span>
          </div>
          <p class="m-0 text-[13px] leading-[1.6] text-home-ink-3">
            {{ repo.detail }}
          </p>
        </a>
      </div>
    </Motion>
  </section>
</template>
