<script setup lang="ts">
import { MotionConfig } from "motion-v";
import DocLinkCard from "./DocLinkCard.vue";
import ProjectActionsDemo from "./ProjectActionsDemo.vue";
import CandidateReviewDemo from "./demo/CandidateReviewDemo.vue";

const readingSwatches = [
  { name: "bg", cssVar: "--yoao-bg", label: "文档画布背景" },
  { name: "surface-alt", cssVar: "--yoao-surface-alt", label: "次级表面" },
  { name: "primary", cssVar: "--yoao-primary", label: "主按钮纯色" },
  { name: "accent", cssVar: "--yoao-accent", label: "交互强调 (Indigo)" },
  { name: "ai", cssVar: "--yoao-ai-solid", label: "AI 推理 (Violet)" },
  { name: "positive", cssVar: "--yoao-positive-solid", label: "通过 / 采纳 (Jade)" },
  { name: "caution", cssVar: "--yoao-caution-solid", label: "警告 / 进行中 (Amber)" },
  { name: "danger", cssVar: "--yoao-danger-solid", label: "危险 / 拒绝 (Ruby)" },
];

const homeSwatches = [
  { name: "home-canvas", cssVar: "--yoao-home-canvas", label: "首页画布 (Vercel / Linear)" },
  { name: "home-surface", cssVar: "--yoao-home-surface", label: "首页面板底色" },
  { name: "home-elevated", cssVar: "--yoao-home-elevated", label: "首页次级抬升底色" },
  { name: "home-inverted", cssVar: "--yoao-home-inverted-bg", label: "极致单色主按钮" },
  { name: "home-ink-1", cssVar: "--yoao-home-ink-1", label: "一级标题文字" },
  { name: "home-ink-2", cssVar: "--yoao-home-ink-2", label: "正文文字" },
  { name: "home-hairline", cssVar: "--yoao-home-hairline", label: "细线边界" },
  { name: "home-signal", cssVar: "--yoao-home-signal", label: "终端确认信号绿" },
];
</script>

<template>
  <MotionConfig reduced-motion="user">
    <div class="yoao-playground yoao-ui min-h-screen bg-home-canvas text-home-ink-1 antialiased">
      <div class="mx-auto max-w-[1440px] px-4 py-14 sm:px-6 lg:px-10 flex flex-col gap-16">
        <header class="flex flex-col gap-3">
          <div class="yoao-home-eyebrow">Internal Reference · /_components</div>
          <h1 class="yoao-home-display text-[36px]">组件与设计令牌字典</h1>
          <p class="max-w-[640px] text-[15px] leading-relaxed text-home-ink-2">
            核对 YOAO-Docs 的双主题单色首页令牌、文档阅读页语义令牌与交互模拟组件。切换顶栏主题按钮可即时验证浅色（Vercel 纸面）与深色（Linear 精密仪器）映射。
          </p>
        </header>

        <section class="flex flex-col gap-4">
          <h2 class="yoao-home-heading text-[20px]">1. 首页单色双主题令牌</h2>
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div
              v-for="swatch in homeSwatches"
              :key="swatch.name"
              class="yoao-home-card overflow-hidden"
            >
              <div
                class="h-14 border-b border-home-hairline"
                :style="{ backgroundColor: `var(${swatch.cssVar})` }"
              ></div>
              <div class="p-3.5">
                <div class="yoao-home-mono text-[12px] text-home-ink-1">{{ swatch.name }}</div>
                <div class="mt-0.5 yoao-home-mono text-[10.5px] text-home-ink-4">{{ swatch.cssVar }}</div>
                <div class="mt-1 text-[12px] text-home-ink-3">{{ swatch.label }}</div>
              </div>
            </div>
          </div>
        </section>

        <section class="flex flex-col gap-4">
          <h2 class="yoao-home-heading text-[20px]">2. 文档阅读页语义令牌</h2>
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div
              v-for="swatch in readingSwatches"
              :key="swatch.name"
              class="yoao-home-card overflow-hidden"
            >
              <div
                class="h-12 border-b border-home-hairline"
                :style="{ backgroundColor: `var(${swatch.cssVar})` }"
              ></div>
              <div class="p-3.5">
                <div class="yoao-home-mono text-[12px] text-home-ink-1">{{ swatch.name }}</div>
                <div class="mt-0.5 yoao-home-mono text-[10.5px] text-home-ink-4">{{ swatch.cssVar }}</div>
                <div class="mt-1 text-[12px] text-home-ink-3">{{ swatch.label }}</div>
              </div>
            </div>
          </div>
        </section>

        <section class="flex flex-col gap-4">
          <h2 class="yoao-home-heading text-[20px]">3. 文档内交互组件</h2>
          <div class="grid gap-6 lg:grid-cols-2">
            <ProjectActionsDemo />
            <CandidateReviewDemo />
          </div>
          <div class="max-w-[420px]">
            <DocLinkCard
              title="DocLinkCard 示例入口"
              desc="细线边框与悬停箭头微动效。"
              href="/user-guide/"
              badge="GUIDE"
            />
          </div>
        </section>
      </div>
    </div>
  </MotionConfig>
</template>
